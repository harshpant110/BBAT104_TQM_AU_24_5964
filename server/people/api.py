import json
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
from django.db.models import Count, ProtectedError, Q
from django.http import HttpResponse
from django.middleware.csrf import get_token
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.utils.crypto import constant_time_compare
from django.utils.encoding import force_bytes
from django.utils.http import urlsafe_base64_decode, urlsafe_base64_encode
from django.utils.text import slugify
from ninja import Router, Schema
from pydantic import Field

from restaurant.models import Restaurant
from restaurant.sheets import download, every_row

from . import audit, limits, twostep
from .access import Problem, SignedIn, needs
from .audit import record
from .fields import Day, Email, Limited, Name, Password, Phone, Reason, Text, TypedUsername, Username
from .middleware import start_session_clock
from .models import AuditEntry, Department, EmergencyAccess, Language, PersonGrant, RoleGrant, Staff, Theme, ThemeMode
from .permissions import GROUP_OF, LENDABLE, PERMISSIONS, ROLE_SUMMARY, Role
from .setup import is_set_up, setup_code
from .shared import door

router = Router()

# ---------------------------------------------------------------- session


def session_state(request):
    user = request.user
    from guests.api import photo_url
    from guests.models import SitePhoto

    restaurant = Restaurant.current()
    logo = SitePhoto.objects.filter(place="logo", is_shown=True).first()
    state = {
        "csrf": get_token(request),
        "set_up": is_set_up(),
        "restaurant": restaurant.name if restaurant else None,
        "logo": photo_url(logo) if logo else None,
        "email_reset": bool(settings.EMAIL_HOST),
        "idle_seconds": settings.SESSION_IDLE_SECONDS,
        "zone": settings.TIME_ZONE,
        "allergen_names": restaurant.allergen_names if restaurant else {},
        "day_starts_at": restaurant.day_starts_at if restaurant else 0,
        "me": None,
        "shared_device": None,
        "blocked": request.is_blocked,  # this phone, see phones/gate.py
    }
    if not user.is_authenticated:
        state["shared_device"] = door(request)
    else:
        state["me"] = {
            "id": user.id,
            "username": user.username,
            "full_name": user.full_name,
            "phone": user.phone,
            "email": user.email,
            "language": user.language,
            "theme": user.theme,
            "theme_mode": user.theme_mode,
            "emergency": user.role == Role.OWNER and EmergencyAccess.active().filter(owner=user).values_list("ends_at", flat=True).first() or None,
            "role": user.role,
            "role_name": user.get_role_display(),
            "must_change_password": user.must_change_password,
            "permissions": [] if user.must_change_password else sorted(user.permissions),
            "has_pin": bool(user.pin),
            "two_step": bool(user.two_step),
            "recovery_left": len(user.recovery),
        }
    return state


@router.get("/session", auth=None)
def read_session(request):
    return session_state(request)


class SetupIn(Schema):
    code: Text
    restaurant_name: Name
    full_name: Name
    username: Username | None = None
    email: Email = ""
    password: Password


@router.post("/setup", auth=None)
def set_up(request, data: SetupIn):
    key = f"setup:{audit.client_address(request)}"
    tries = limits.take((key, 10))
    if not tries:
        raise too_many_tries()
    if is_set_up():
        raise Problem(409, "already_set_up", "This restaurant is already set up. Sign in instead.")
    if not constant_time_compare(data.code.lower(), setup_code()):
        raise Problem(400, "wrong_code", "That setup token is not right.", {"code": "Check the token on the server."})
    limits.give_back(tries)
    if not data.username and not data.email:
        raise Problem(422, "no_name", "Enter your email address. You sign in with it.", {"email": "Enter an email address."})
    owner = Staff(username=data.username or free_username(data), full_name=data.full_name, email=data.email, role=Role.OWNER)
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
    code: Limited(12) = ""


@router.post("/sign-in", auth=None)
def sign_in(request, data: SignInIn):
    address = audit.client_address(request)
    known = Staff.objects.known_as(data.username)
    name = known.username if known else data.username  # one count, whichever of their names somebody tries
    pair, whole_address = f"signin:{name}|{address}", f"signin:{address}"
    tries = limits.take((pair, 5), (whole_address, 30))
    if not tries:
        raise too_many_tries()
    user = authenticate(request, username=name, password=data.password)
    if user is None:
        # Only name accounts that exist: people sometimes type their password in the username box.
        record(request, "sign_in_failed", subject=known.full_name if known else "Unknown username")
        raise Problem(400, "wrong_sign_in", "That username and password do not match.")
    limits.give_back(tries)
    if user.two_step:
        if not data.code:
            raise Problem(400, "code_needed", "Enter the code from your app.")
        twostep.require(request, user, data.code)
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
    request.session["began"] = request.session["seen"]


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
    tries = limits.take((key, 5))
    if not tries:
        raise too_many_tries()
    if not user.check_password(data.current):
        raise Problem(400, "wrong_password", "Your current password is not right.", {"current": "Not right."})
    limits.give_back(tries)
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


class MyProfileIn(ProfileIn):
    language: Language | None = None


@router.put("/me", auth=SignedIn())
def change_my_profile(request, data: MyProfileIn):
    save_with_audit(request, request.user, data.dict(exclude_none=True), "profile_changed")
    return session_state(request)


class ThemeIn(Schema):
    theme: Theme
    theme_mode: ThemeMode | Literal[""] = ""


@router.put("/me/theme", auth=SignedIn())
def change_my_theme(request, data: ThemeIn):
    Staff.objects.filter(pk=request.user.pk).update(**data.dict())
    return data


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
    if not data.username:
        raise Problem(422, "no_username", "Check the marked fields.", {"username": "Enter your username."})
    key = f"forgot:{audit.client_address(request)}"
    if not limits.take((key, 5)):
        raise too_many_tries()
    user = Staff.objects.known_as(data.username)
    if user and user.is_active and user.email:
        link = f"{settings.PUBLIC_URL}/staff/reset/{urlsafe_base64_encode(force_bytes(user.pk))}/{default_token_generator.make_token(user)}"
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
    tries = limits.take((f"reset:{audit.client_address(request)}", 10))
    if not tries:
        raise too_many_tries()
    try:
        user = Staff.objects.get(pk=int(urlsafe_base64_decode(data.who)), is_active=True)
    except (ValueError, OverflowError, Staff.DoesNotExist):
        user = None
    if user is None or not default_token_generator.check_token(user, data.token):
        raise Problem(400, "bad_link", "This link has expired or was already used. Ask for a new one.")
    limits.give_back(tries)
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
    department: int | None = None


class NewMemberIn(MemberIn):
    username: Username | None = None  # empty: made from the email address or the name
    password: Password | None = None  # empty: a temporary one is made and shown once


class WhyIn(Schema):
    reason: Limited(300) = ""


def temporary_password():
    return "-".join("".join(secrets.choice(twostep.LETTERS) for _ in range(4)) for _ in range(4))


def describe(person, viewer):
    mine = viewer.looks_after(person.role)
    return {
        "id": person.id,
        "username": person.username if mine else None,
        "full_name": person.full_name,
        "role": person.role,
        "role_name": person.get_role_display(),
        "department": person.department_id,
        "is_active": person.is_active,
        "last_sign_in": person.last_login,
        "waiting_for_password": person.must_change_password,
        "two_step": bool(person.two_step) if mine else None,
        # Contact details only for the people this viewer looks after.
        "phone": person.phone if mine else None,
        "email": person.email if mine else None,
        "can_edit": mine,
        "discount_percent_limit": person.discount_percent_limit if mine else None,
        "discount_amount_limit": person.discount_amount_limit if mine else None,
        "exceptions": getattr(person, "exceptions", 0) if mine else 0,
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


def department_of(data):
    return get_object_or_404(Department, pk=data.department) if data.department else None


@router.get("/team", auth=needs("manage_team"))
def list_team(request):
    now = timezone.now()
    own = Count("own_rights", filter=Q(own_rights__until=None) | Q(own_rights__until__gt=now))
    return {
        "members": [describe(person, request.user) for person in Staff.objects.annotate(exceptions=own).order_by("created_at", "id")],
        "roles": [{"code": r.value, "name": r.label} for r in Role if request.user.looks_after(r)],
        "departments": list(Department.objects.values("id", "name")),
    }


def free_username(data):
    """Nobody has to think one up: people sign in with their email address or phone number too."""
    stem = (slugify(data.email.partition("@")[0]) or slugify(data.full_name) or "staff")[:34]
    stem = stem if len(stem) > 2 else f"{stem}-staff"
    taken = set(Staff.objects.filter(username__startswith=stem).values_list("username", flat=True))
    return next(name for name in (stem, *(f"{stem}-{n}" for n in range(2, 10_000))) if name not in taken)


@router.post("/team", auth=needs("manage_team"))
def add_member(request, data: NewMemberIn):
    check_role(request, data.role)
    if data.email and Staff.objects.filter(email__iexact=data.email).exists():
        raise Problem(409, "email_taken", "A staff account with this email already exists", {"email": "Already taken."})
    if data.password and not (data.username or data.email or data.phone):
        raise Problem(422, "no_name", "Enter an email address or a phone number. They sign in with it.", {"email": "Or a phone number."})
    password = temporary_password() if data.password is None else ""
    department = department_of(data)
    person = Staff(
        **data.dict(exclude={"department", "username", "password"}),
        username=data.username or free_username(data),
        department=department,
        must_change_password=bool(password),
    )
    if data.password is not None:
        check_password_strength(data.password, person, "password")
    person.set_password(password or data.password)
    try:
        with transaction.atomic():
            person.save()
            record(request, "staff_added", subject=person, role=person.role, username=person.username)
    except IntegrityError:
        raise Problem(409, "username_taken", "That username is taken.", {"username": "Already taken."}) from None
    return {"member": describe(person, request.user), "temporary_password": password}


@router.delete("/team/{int:member_id}", auth=needs("manage_team"))
@transaction.atomic
def delete_member(request, member_id: int):
    """Only an account nothing was ever done with. Any other is switched off, so history keeps its names."""
    person = member_to_change(request, member_id)
    record(request, "staff_deleted", subject=person, role=person.role, username=person.username)
    try:
        with transaction.atomic():
            person.delete()
    except ProtectedError:
        raise Problem(409, "has_history", "This staff account has order, purchase, or inventory history and cannot be deleted. Disable it instead.") from None
    return {"removed": True}


@router.put("/team/{int:member_id}", auth=needs("manage_team"))
@transaction.atomic
def change_member(request, member_id: int, data: MemberIn):
    person = member_to_change(request, member_id)
    check_role(request, data.role)
    department = department_of(data)
    if person.department != department:
        record(request, "staff_changed", subject=person, department=[str(person.department or ""), str(department or "")])
        person.department = department
        person.save(update_fields=["department"])
    save_with_audit(request, person, data.dict(exclude={"department"}), "staff_changed")
    return describe(person, request.user)


@router.post("/team/{int:member_id}/password", auth=needs("manage_team"))
@transaction.atomic
def give_new_password(request, member_id: int):
    person = member_to_change(request, member_id)
    password = temporary_password()
    person.set_password(password)  # this also ends their open sessions
    person.must_change_password = True
    person.pin = ""  # whoever knew the old password may know this too
    person.save(update_fields=["password", "must_change_password", "pin"])
    record(request, "staff_password_reset", subject=person)
    return {"member": describe(person, request.user), "temporary_password": password}


@router.post("/team/{int:member_id}/switch-off", auth=needs("manage_team"))
@transaction.atomic
def switch_off(request, member_id: int, data: WhyIn):
    return set_active(request, member_id, False, data.reason)


@router.post("/team/{int:member_id}/switch-on", auth=needs("manage_team"))
@transaction.atomic
def switch_on(request, member_id: int, data: WhyIn):
    return set_active(request, member_id, True, data.reason)


def set_active(request, member_id, active, reason):
    person = member_to_change(request, member_id)
    if person.is_active != active:
        person.is_active = active
        person.save(update_fields=["is_active"])
        record(request, "staff_switched_on" if active else "staff_switched_off", subject=person, reason=reason)
    return describe(person, request.user)


class DepartmentIn(Schema):
    id: int | None = None
    name: Limited(60, 2)


class DepartmentsIn(Schema):
    names: Annotated[list[DepartmentIn], Field(max_length=50)]


@router.put("/departments", auth=needs("manage_team"))
@transaction.atomic
def save_departments(request, data: DepartmentsIn):
    """The whole list as it should be. Whoever was in one that is gone is in none."""
    before = {d.id: d for d in Department.objects.select_for_update()}
    if len({row.name.lower() for row in data.names}) < len(data.names):
        raise Problem(422, "same_name", "Two departments have the same name.")
    kept = {row.id: row.name for row in data.names if row.id in before}
    Department.objects.exclude(pk__in=kept).delete()
    for department_id in kept:  # two names may change places, so the old ones step aside first
        Department.objects.filter(pk=department_id).update(name=f"~{department_id}")
    for department_id, name in kept.items():
        Department.objects.filter(pk=department_id).update(name=name)
    Department.objects.bulk_create(Department(name=row.name) for row in data.names if row.id not in before)
    record(request, "departments_changed", subject="Departments", names=", ".join(row.name for row in data.names))
    return list_team(request)


# ---------------------------------------------------------------- rights of one person


def rights_state(person):
    by_role = set(RoleGrant.objects.filter(role=person.role).values_list("permission", flat=True))
    own = {one.permission: one for one in person.own_rights.all() if not one.until or one.until > timezone.now()}
    return {
        "person": {"id": person.id, "name": person.full_name, "role_name": person.get_role_display()},
        "rights": [
            {
                "code": code, "group": group, "label": p.label, "help": p.help, "by_role": code in by_role and person.role in p.allowed, "may_have": person.role in p.allowed,
                "own": own[code].gives if code in own else None, "until": last_day(own[code].until) if code in own and own[code].until else None,
            }
            for code, group in GROUP_OF.items()
            for p in [PERMISSIONS[code]]
        ],
        "reason": next((one.reason for one in own.values() if one.reason), ""),
    }  # fmt: skip


def last_day(until):
    return timezone.localtime(until).date() - timedelta(days=1)


def someone_else(request, member_id):
    person = get_object_or_404(Staff.objects.select_for_update(), pk=member_id)
    if person.role == Role.OWNER:  # so nobody can ever change their own, and the Owner always has all of theirs
        raise Problem(403, "not_the_owner", "The Owner's rights cannot be changed.")
    return person


@router.get("/team/{int:member_id}/rights", auth=needs("edit_roles"))
@transaction.atomic
def read_rights(request, member_id: int):
    return rights_state(someone_else(request, member_id))


class RightIn(Schema):
    code: Text
    gives: bool
    until: Day | None = None  # the last day it counts


class RightsIn(Schema):
    rights: Annotated[list[RightIn], Field(max_length=100)]
    reason: Limited(200) = ""


@router.put("/team/{int:member_id}/rights", auth=needs("edit_roles"))
@transaction.atomic
def change_rights(request, member_id: int, data: RightsIn):
    """What this person has more or less than their role: the whole list. It counts from their next click."""
    person = someone_else(request, member_id)
    codes = [one.code for one in data.rights]
    if len(set(codes)) < len(codes) or any(code not in PERMISSIONS or person.role not in PERMISSIONS[code].allowed for code in codes):
        raise Problem(422, "wrong_right", f"A {person.get_role_display()} cannot have one of these rights.")
    today = timezone.localdate()
    if any(one.until and one.until < today for one in data.rights):
        raise Problem(422, "wrong_day", "A last day is in the past.")

    def said(rows):
        named = (
            (f"with: {PERMISSIONS[code].label}" if gives else f"without: {PERMISSIONS[code].label}", until)
            for code, gives, until in rows
            if code in PERMISSIONS
        )
        return ", ".join(f"{right} until {last_day(until):%d %b %Y}" if until else right for right, until in named)

    before = said(person.own_rights.values_list("permission", "gives", "until"))
    person.own_rights.all().delete()
    PersonGrant.objects.bulk_create(
        PersonGrant(
            person=person, permission=one.code, gives=one.gives, reason=data.reason,
            until=timezone.make_aware(datetime.combine(one.until + timedelta(days=1), time())) if one.until else None,
        )
        for one in data.rights
    )  # fmt: skip
    after = said(person.own_rights.values_list("permission", "gives", "until"))
    if before != after:
        record(request, "rights_changed", subject=person, rights=[before, after], reason=data.reason)
    return rights_state(person)


# ---------------------------------------------------------------- roles


def roles_state():
    held = {role: set() for role in Role.values}
    for grant in RoleGrant.objects.all():
        held[grant.role].add(grant.permission)
    return {
        "permissions": [
            {
                "code": code,
                "group": group,
                "label": PERMISSIONS[code].label,
                "help": PERMISSIONS[code].help,
                "allowed": sorted(PERMISSIONS[code].allowed),
                "locked": sorted(PERMISSIONS[code].locked),
            }
            for code, group in GROUP_OF.items()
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
        record(
            request,
            "role_changed",
            subject=role.label,
            added=sorted(PERMISSIONS[c].label for c in added),
            removed=sorted(PERMISSIONS[c].label for c in removed),
        )
    return roles_state()


# ---------------------------------------------------------------- emergency access


def emergency_state(request):
    active = EmergencyAccess.active().filter(owner=request.user).first()
    return {
        "can_borrow": [{"code": code, "label": PERMISSIONS[code].label, "help": PERMISSIONS[code].help} for code in LENDABLE],
        "active": active and {"permissions": active.permissions, "reason": active.reason, "starts_at": active.starts_at, "ends_at": active.ends_at},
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
    record(request, "emergency_started", reason=data.reason, allowed=[PERMISSIONS[c].label for c in lent.permissions], minutes=data.minutes)
    return emergency_state(request)


@router.post("/emergency/end", auth=needs("edit_roles"))
@transaction.atomic
def end_emergency(request):
    if EmergencyAccess.active().filter(owner=request.user).update(ends_at=timezone.now()):
        record(request, "emergency_ended")
    return emergency_state(request)


# ---------------------------------------------------------------- audit log

PAGE = 20


def audit_entries(request, entity, since, until):
    entries = AuditEntry.objects.all() if request.user.can("pay_wages") else AuditEntry.objects.exclude(action__in=audit.ABOUT_PAY)
    if since:
        entries = entries.filter(at__gte=start_of(since))
    if until:
        entries = entries.filter(at__lt=start_of(until + timedelta(days=1)))
    if entity:
        entries = entries.filter(action__in=[action for action in audit.ACTIONS if audit.about(action) == entity])
    return entries


@router.get("/audit", auth=needs("view_audit_log"))
def read_audit(request, entity: str = "", since: Day | None = None, until: Day | None = None, page: Annotated[int, Field(ge=1, le=100_000)] = 1):
    entries = audit_entries(request, entity, since, until)
    used = {audit.about(action) for action in audit_entries(request, "", None, None).order_by().values_list("action", flat=True).distinct()}
    return {
        "total": entries.count(),
        "page_size": PAGE,
        "entities": sorted(used),
        "entries": [
            {
                "id": e.id, "at": e.at, "who": e.actor_name, "role": Role(e.actor_role).label if e.actor_role else "",
                "action": audit.ACTIONS.get(e.action, e.action), "entity": audit.about(e.action), "subject": e.subject,
                "reason": e.reason, "details": e.details, "address": e.address,
            }
            for e in entries[(page - 1) * PAGE : page * PAGE]
        ],
    }  # fmt: skip


@router.get("/audit/file.{kind}", auth=needs("export_reports"))
def take_audit(request, kind: Literal["csv", "xlsx", "pdf"], entity: str = "", since: Day | None = None, until: Day | None = None):
    """Every line that matches the filters, the newest first."""
    from reports.tables import Table, as_pdf

    if not request.user.can("view_audit_log"):
        raise Problem(403, "not_allowed", "Your role does not allow this.")
    head = ["When", "Who", "Role", "What", "About", "Reason", "Details", "Address"]
    rows = [
        [
            e.at, e.actor_name, Role(e.actor_role).label if e.actor_role else "", audit.ACTIONS.get(e.action, e.action), e.subject, e.reason,
            json.dumps(e.details, ensure_ascii=False) if e.details else "", e.address or "",
        ]
        for e in every_row(audit_entries(request, entity, since, until)).iterator()
    ]  # fmt: skip
    name = f"audit-log-{timezone.localdate()}"
    if kind == "pdf":
        lines = [[f"{timezone.localtime(at):%d %b %Y %H:%M}", *rest] for at, *rest in rows]
        file = HttpResponse(
            as_pdf("Audit log", f"{since or 'From the start'} to {until or 'today'}", Restaurant.current(), Table([(one, "text") for one in head], lines)),
            content_type="application/pdf",
        )
        file["Content-Disposition"], file["Cache-Control"] = f'attachment; filename="{name}.pdf"', "private, no-store"
    else:
        file = download(name, {"Audit log": [head, *rows]}, kind)
    record(request, "audit_taken", lines=len(rows), file=kind)
    return file


def start_of(day):
    return timezone.make_aware(datetime.combine(day, time.min))
