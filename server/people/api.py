import secrets
import threading
from datetime import datetime, time, timedelta
from typing import Annotated, Literal

from django.conf import settings
from django.contrib.auth import authenticate, login, logout, password_validation, update_session_auth_hash
from django.contrib.auth.tokens import default_token_generator
from django.core.exceptions import ValidationError
from django.core.mail import send_mail
from django.db import IntegrityError, transaction
from django.middleware.csrf import get_token
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.utils.crypto import constant_time_compare
from django.utils.encoding import force_bytes
from django.utils.http import urlsafe_base64_decode, urlsafe_base64_encode
from ninja import Router, Schema
from pydantic import Field

from restaurant.models import Restaurant

from . import audit, limits
from .access import Problem, SignedIn, needs
from .audit import record
from .fields import Day, Email, Name, Password, Phone, Reason, Text, TypedUsername, Username
from .middleware import start_session_clock
from .models import AuditEntry, EmergencyAccess, RoleGrant, Staff
from .permissions import LENDABLE, PERMISSIONS, ROLE_SUMMARY, Role
from .setup import is_set_up, setup_code

router = Router()

# ---------------------------------------------------------------- session


def session_state(request):
    user = request.user
    restaurant = Restaurant.current()
    state = {
        "csrf": get_token(request),
        "set_up": is_set_up(),
        "restaurant": restaurant.name if restaurant else None,
        "email_reset": bool(settings.EMAIL_HOST),
        "idle_seconds": settings.SESSION_IDLE_SECONDS,
        "me": None,
    }
    if user.is_authenticated:
        state["me"] = {
            "id": user.id,
            "username": user.username,
            "full_name": user.full_name,
            "phone": user.phone,
            "email": user.email,
            "role": user.role,
            "role_name": user.get_role_display(),
            "must_change_password": user.must_change_password,
            "permissions": [] if user.must_change_password else sorted(user.permissions),
            "has_pin": bool(user.pin),
        }
    return state


@router.get("/session", auth=None)
def read_session(request):
    return session_state(request)


class SetupIn(Schema):
    code: Text
    restaurant_name: Name
    full_name: Name
    username: Username
    password: Password


@router.post("/setup", auth=None)
def set_up(request, data: SetupIn):
    key = f"setup:{audit.client_address(request)}"
    if limits.too_many(key, 10):
        raise too_many_tries()
    if is_set_up():
        raise Problem(409, "already_set_up", "This restaurant is already set up. Sign in instead.")
    if not constant_time_compare(data.code.lower(), setup_code()):
        limits.count(key)
        raise Problem(400, "wrong_code", "That setup code is not right.", {"code": "Check the code on the server."})
    owner = Staff(username=data.username, full_name=data.full_name, role=Role.OWNER)
    check_password_strength(data.password, owner, field="password")
    owner.set_password(data.password)
    try:
        with transaction.atomic():
            owner.save()  # the database allows one Owner, so two people setting up at once cannot both win
            Restaurant.objects.create(name=data.restaurant_name)
            record(request, "setup", actor=owner, subject=data.restaurant_name)
    except IntegrityError:
        raise Problem(409, "already_set_up", "This restaurant is already set up. Sign in instead.") from None
    sign_in_as(request, owner)
    return session_state(request)


class SignInIn(Schema):
    username: TypedUsername
    password: Password


@router.post("/sign-in", auth=None)
def sign_in(request, data: SignInIn):
    address = audit.client_address(request)
    pair, whole_address = f"signin:{data.username}|{address}", f"signin:{address}"
    if limits.too_many(pair, 5) or limits.too_many(whole_address, 30):
        raise too_many_tries()
    user = authenticate(request, username=data.username, password=data.password)
    if user is None:
        limits.count(pair, whole_address)
        # Only name accounts that exist: people sometimes type their password in the username box.
        known = Staff.objects.filter(username=data.username).first()
        record(request, "sign_in_failed", subject=known.full_name if known else "Unknown username")
        raise Problem(400, "wrong_sign_in", "That username and password do not match.")
    limits.forget(pair)
    sign_in_as(request, user)
    record(request, "signed_in", actor=user)
    return session_state(request)


@router.post("/sign-out", auth=SignedIn(with_temporary_password=True))
def sign_out(request):
    record(request, "signed_out")
    logout(request)
    return session_state(request)


def sign_in_as(request, user):
    login(request, user, backend="django.contrib.auth.backends.ModelBackend")
    start_session_clock(request)


def too_many_tries():
    return Problem(429, "too_many_tries", "Too many tries. Wait 15 minutes, then try again.")


def check_password_strength(password, user, field):
    try:
        password_validation.validate_password(password, user)
    except ValidationError as error:
        raise Problem(422, "weak_password", "Choose a stronger password.", {field: " ".join(error.messages)}) from None


# ---------------------------------------------------------------- my account


class PasswordIn(Schema):
    current: Password
    new: Password


@router.post("/me/password", auth=SignedIn(with_temporary_password=True))
def change_my_password(request, data: PasswordIn):
    user = request.user
    key = f"password:{user.id}"
    if limits.too_many(key, 5):
        raise too_many_tries()
    if not user.check_password(data.current):
        limits.count(key)
        raise Problem(400, "wrong_password", "Your current password is not right.", {"current": "Not right."})
    if data.new == data.current:
        raise Problem(422, "same_password", "Choose a different password.", {"new": "This is your current password."})
    check_password_strength(data.new, user, field="new")
    limits.forget(key)
    user.set_password(data.new)
    user.must_change_password = False
    with transaction.atomic():
        user.save(update_fields=["password", "must_change_password"])
        record(request, "password_changed")
    update_session_auth_hash(request, user)  # keeps this session; every other one ends
    start_session_clock(request)
    return session_state(request)


class ProfileIn(Schema):
    full_name: Name
    phone: Phone = ""
    email: Email = ""


@router.put("/me", auth=SignedIn())
def change_my_profile(request, data: ProfileIn):
    save_with_audit(request, request.user, data.dict(), "profile_changed")
    return session_state(request)


def save_with_audit(request, person, new, action):
    before = {field: getattr(person, field) for field in new}
    changed = audit.changes(before, new)
    if not changed:
        return
    for field, value in new.items():
        setattr(person, field, value)
    with transaction.atomic():
        person.save(update_fields=list(changed))
        # Phone numbers and addresses stay out of the log; that they changed is enough.
        private = {"phone", "email"}
        record(request, action, subject=person, **{k: v if k not in private else "changed" for k, v in changed.items()})


class ForgotIn(Schema):
    username: TypedUsername


@router.post("/password/forgot", auth=None)
def forgot_password(request, data: ForgotIn):
    if not settings.EMAIL_HOST:
        raise Problem(409, "no_email", "Reset by email is not switched on. Ask your Manager or the Owner for a new password.")
    key = f"forgot:{audit.client_address(request)}"
    if limits.too_many(key, 5):
        raise too_many_tries()
    limits.count(key)
    user = Staff.objects.filter(username=data.username, is_active=True).exclude(email="").first()
    if user:
        link = "{}/staff/reset/{}/{}".format(
            settings.PUBLIC_URL, urlsafe_base64_encode(force_bytes(user.pk)), default_token_generator.make_token(user)
        )
        record(request, "password_reset_asked", subject=user)
        # In the background, so the reply takes the same time whether or not the account exists.
        threading.Thread(
            target=send_mail,
            args=(
                "Reset your RestroFlow password",
                f"Hello {user.full_name},\n\nOpen this link within one hour to choose a new password:\n{link}\n\n"
                "If you did not ask for this, ignore this email.",
                None,
                [user.email],
            ),
        ).start()
    return {"sent": True}


class ResetIn(Schema):
    who: Text
    token: Text
    new: Password


@router.post("/password/reset", auth=None)
def reset_password(request, data: ResetIn):
    key = f"reset:{audit.client_address(request)}"
    if limits.too_many(key, 10):
        raise too_many_tries()
    try:
        user = Staff.objects.get(pk=int(urlsafe_base64_decode(data.who)), is_active=True)
    except (ValueError, OverflowError, Staff.DoesNotExist):
        user = None
    if user is None or not default_token_generator.check_token(user, data.token):
        limits.count(key)
        raise Problem(400, "bad_link", "This link has expired or was already used. Ask for a new one.")
    check_password_strength(data.new, user, field="new")
    user.set_password(data.new)
    user.must_change_password = False
    with transaction.atomic():
        user.save(update_fields=["password", "must_change_password"])
        record(request, "password_reset_used", subject=user)
    return {"done": True}


# ---------------------------------------------------------------- team


class MemberIn(ProfileIn):
    role: Role


class NewMemberIn(MemberIn):
    username: Username


class ReasonIn(Schema):
    reason: Reason


def temporary_password():
    # No 0/O or 1/l/i, because someone reads this out loud.
    letters = "abcdefghjkmnpqrstuvwxyz23456789"
    return "-".join("".join(secrets.choice(letters) for _ in range(4)) for _ in range(4))


def describe(person, viewer):
    mine = viewer.looks_after(person.role)
    return {
        "id": person.id,
        "username": person.username if mine else None,
        "full_name": person.full_name,
        "role": person.role,
        "role_name": person.get_role_display(),
        "is_active": person.is_active,
        "last_sign_in": person.last_login,
        "waiting_for_password": person.must_change_password,
        # Contact details only for the people this viewer looks after.
        "phone": person.phone if mine else None,
        "email": person.email if mine else None,
        "can_edit": mine,
    }


def member_to_change(request, member_id):
    """Loads and locks a staff account, and refuses if this viewer does not look after it."""
    person = get_object_or_404(Staff.objects.select_for_update(), pk=member_id)
    if not request.user.looks_after(person.role):
        raise Problem(403, "not_your_team", f"You cannot change a {person.get_role_display()} account.")
    return person


def check_role(request, role):
    if not request.user.looks_after(role):
        raise Problem(403, "not_your_team", f"You cannot give someone the {Role(role).label} role.", {"role": "Not allowed."})


@router.get("/team", auth=needs("manage_team"))
def list_team(request):
    return {
        "members": [describe(person, request.user) for person in Staff.objects.all()],
        "roles": [{"code": r.value, "name": r.label} for r in Role if request.user.looks_after(r)],
    }


@router.post("/team", auth=needs("manage_team"))
def add_member(request, data: NewMemberIn):
    check_role(request, data.role)
    password = temporary_password()
    person = Staff(**data.dict(), must_change_password=True)
    person.set_password(password)
    try:
        with transaction.atomic():
            person.save()
            record(request, "staff_added", subject=person, role=person.role, username=person.username)
    except IntegrityError:
        raise Problem(409, "username_taken", "That username is taken.", {"username": "Already taken."}) from None
    return {"member": describe(person, request.user), "temporary_password": password}


@router.put("/team/{int:member_id}", auth=needs("manage_team"))
@transaction.atomic
def change_member(request, member_id: int, data: MemberIn):
    person = member_to_change(request, member_id)
    check_role(request, data.role)
    save_with_audit(request, person, data.dict(), "staff_changed")
    return describe(person, request.user)


@router.post("/team/{int:member_id}/password", auth=needs("manage_team"))
@transaction.atomic
def give_new_password(request, member_id: int):
    person = member_to_change(request, member_id)
    password = temporary_password()
    person.set_password(password)  # this also ends their open sessions
    person.must_change_password = True
    person.save(update_fields=["password", "must_change_password"])
    record(request, "staff_password_reset", subject=person)
    return {"member": describe(person, request.user), "temporary_password": password}


@router.post("/team/{int:member_id}/switch-off", auth=needs("manage_team"))
@transaction.atomic
def switch_off(request, member_id: int, data: ReasonIn):
    return set_active(request, member_id, False, data.reason)


@router.post("/team/{int:member_id}/switch-on", auth=needs("manage_team"))
@transaction.atomic
def switch_on(request, member_id: int, data: ReasonIn):
    return set_active(request, member_id, True, data.reason)


def set_active(request, member_id, active, reason):
    person = member_to_change(request, member_id)
    if person.is_active != active:
        person.is_active = active
        person.save(update_fields=["is_active"])
        record(request, "staff_switched_on" if active else "staff_switched_off", subject=person, reason=reason)
    return describe(person, request.user)


# ---------------------------------------------------------------- roles


def roles_state():
    held = {role: set() for role in Role.values}
    for grant in RoleGrant.objects.all():
        held[grant.role].add(grant.permission)
    return {
        "permissions": [
            {"code": code, "label": p.label, "help": p.help, "allowed": sorted(p.allowed), "locked": sorted(p.locked)}
            for code, p in PERMISSIONS.items()
        ],
        "roles": [
            {
                "code": role.value,
                "name": role.label,
                "summary": ROLE_SUMMARY[role],
                "permissions": sorted(c for c in held[role] if c in PERMISSIONS and role in PERMISSIONS[c].allowed),
                "people": Staff.objects.filter(role=role, is_active=True).count(),
            }
            for role in Role
        ],
    }


@router.get("/roles", auth=needs("edit_roles"))
def list_roles(request):
    return roles_state()


class RoleIn(Schema):
    permissions: list[str]


@router.put("/roles/{role}", auth=needs("edit_roles"))
@transaction.atomic
def change_role(request, role: Role, data: RoleIn):
    wanted = set(data.permissions)
    for code in wanted:
        if code not in PERMISSIONS or role not in PERMISSIONS[code].allowed:
            raise Problem(422, "not_for_this_role", f"The {role.label} role cannot have this permission.")
    for code, permission in PERMISSIONS.items():
        if role in permission.locked and code not in wanted:
            raise Problem(422, "always_on", f"The {role.label} role always keeps “{permission.label}”.")
    held = set(RoleGrant.objects.select_for_update().filter(role=role).values_list("permission", flat=True))
    added, removed = wanted - held, held - wanted
    if added or removed:
        RoleGrant.objects.filter(role=role, permission__in=removed).delete()
        RoleGrant.objects.bulk_create([RoleGrant(role=role, permission=c) for c in added], ignore_conflicts=True)
        record(request, "role_changed", subject=role.label, added=sorted(added), removed=sorted(removed))
    return roles_state()


# ---------------------------------------------------------------- emergency access


def emergency_state(request):
    active = EmergencyAccess.active().filter(owner=request.user).first()
    return {
        "can_borrow": [{"code": code, "label": PERMISSIONS[code].label, "help": PERMISSIONS[code].help} for code in LENDABLE],
        "active": active
        and {"permissions": active.permissions, "reason": active.reason, "starts_at": active.starts_at, "ends_at": active.ends_at},
    }


# Only the Owner can hold edit_roles, so it guards this too.
@router.get("/emergency", auth=needs("edit_roles"))
def read_emergency(request):
    return emergency_state(request)


class EmergencyIn(Schema):
    permissions: list[Literal[LENDABLE]] = Field(min_length=1, max_length=len(LENDABLE))
    minutes: Annotated[int, Field(ge=15, le=240)]
    reason: Reason


@router.post("/emergency", auth=needs("edit_roles"))
@transaction.atomic
def start_emergency(request, data: EmergencyIn):
    """Lends the Owner a few operational permissions. Nobody has to remember to take them back."""
    Staff.objects.select_for_update().get(pk=request.user.pk)
    if EmergencyAccess.active().filter(owner=request.user).exists():
        raise Problem(409, "already_active", "Emergency access is already on. End it first.")
    lent = EmergencyAccess.objects.create(
        owner=request.user, permissions=sorted(set(data.permissions)), reason=data.reason,
        ends_at=timezone.now() + timedelta(minutes=data.minutes),
    )  # fmt: skip
    record(request, "emergency_started", reason=data.reason, allowed=lent.permissions, minutes=data.minutes)
    return emergency_state(request)


@router.post("/emergency/end", auth=needs("edit_roles"))
@transaction.atomic
def end_emergency(request):
    if EmergencyAccess.active().filter(owner=request.user).update(ends_at=timezone.now()):
        record(request, "emergency_ended")
    return emergency_state(request)


# ---------------------------------------------------------------- audit log

PAGE = 50


@router.get("/audit", auth=needs("view_audit_log"))
def read_audit(
    request, action: str = "", person: int | None = None, since: Day | None = None, until: Day | None = None, page: int = 1
):
    entries = AuditEntry.objects.all()
    if action:
        entries = entries.filter(action=action)
    if person:
        entries = entries.filter(actor_id=person)
    if since:
        entries = entries.filter(at__gte=start_of(since))
    if until:
        entries = entries.filter(at__lt=start_of(until + timedelta(days=1)))
    start = (max(1, min(page, 10_000)) - 1) * PAGE
    rows = list(entries[start : start + PAGE + 1])
    return {
        "entries": [
            {
                "id": e.id,
                "at": e.at,
                "who": e.actor_name,
                "role": Role(e.actor_role).label if e.actor_role else "",
                "action": audit.ACTIONS.get(e.action, e.action),
                "subject": e.subject,
                "reason": e.reason,
                "details": e.details,
                "address": e.address,
            }
            for e in rows[:PAGE]
        ],
        "more": len(rows) > PAGE,
        "actions": [{"code": code, "name": name} for code, name in audit.ACTIONS.items()],
        "people": [{"id": s.id, "name": s.full_name} for s in Staff.objects.all()],
    }


def start_of(day):
    return timezone.make_aware(datetime.combine(day, time.min))
