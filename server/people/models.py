import re
from functools import cached_property

from django.contrib.auth.base_user import AbstractBaseUser, BaseUserManager
from django.db import models
from django.db.models import Func, Q, Value
from django.db.models.functions import Lower
from django.utils import timezone

from .permissions import LENDABLE, LOOKS_AFTER, PERMISSIONS, Role


class Department(models.Model):
    """A name for people who work together, such as Bar or Service. The Manager makes them."""

    name = models.CharField(max_length=60, unique=True)

    class Meta:
        ordering = [Lower("name")]

    def __str__(self):
        return self.name


class StaffManager(BaseUserManager):
    def get_by_natural_key(self, username):
        return self.get(username=username.lower())

    def known_as(self, typed):
        """Whoever signs in with this username, email address or phone number. Nobody when two people share it."""
        found = list(self.filter(username=typed.lower()))
        if not found and "@" in typed:
            found = list(self.filter(email__iexact=typed, is_active=True)[:2])
        elif not found and len(digits := re.sub(r"\D", "", typed)[-10:]) >= 7:  # with or without the country code
            only_digits = Func("phone", Value(r"\D"), Value(""), Value("g"), function="regexp_replace", output_field=models.TextField())
            found = list(self.annotate(digits=only_digits).filter(digits__endswith=digits, is_active=True)[:2])
        return found[0] if len(found) == 1 else None


class Language(models.TextChoices):
    """What the staff screens speak. For another one: its name here and in web/src/language.ts, its words in web/src/words."""

    ENGLISH = "en", "English"
    HINDI = "hi", "हिन्दी"


class Theme(models.TextChoices):
    """The colours of the staff screens, see web/src/theme.ts."""

    DEFAULT_LIGHT = "default-light", "Default Light"
    MIDNIGHT_DARK = "midnight-dark", "Midnight Dark"
    OCEAN_BLUE = "ocean-blue", "Ocean Blue"
    EMERALD_GREEN = "emerald-green", "Emerald Green"
    VIOLET = "violet", "Violet"


class ThemeMode(models.TextChoices):
    LIGHT = "light", "Light"
    DARK = "dark", "Dark"


class Staff(AbstractBaseUser):
    """One person, one account. Accounts are switched off, never deleted, so history keeps its names."""

    username = models.CharField(max_length=40, unique=True)  # always lower case
    full_name = models.CharField(max_length=120)
    role = models.CharField(max_length=20, choices=Role)
    phone = models.CharField(max_length=20, blank=True)
    email = models.EmailField(blank=True)
    language = models.CharField(max_length=5, choices=Language, blank=True)  # empty: whatever the device speaks
    theme = models.CharField(max_length=20, choices=Theme, default=Theme.MIDNIGHT_DARK)
    theme_mode = models.CharField(max_length=5, choices=ThemeMode, blank=True)  # empty: as the theme is by itself
    department = models.ForeignKey(Department, null=True, on_delete=models.SET_NULL, related_name="people")
    is_active = models.BooleanField(default=True)
    must_change_password = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    # What this person may take off a bill alone, when it is less than the restaurant allows. 0% means every discount needs approval.
    discount_percent_limit = models.DecimalField(max_digits=5, decimal_places=2, null=True)
    discount_amount_limit = models.PositiveIntegerField(null=True)  # paise; empty means the percentage alone decides
    home = models.JSONField(default=dict)  # how they arranged their first page
    pin = models.CharField(max_length=128, blank=True)  # hashed; signs in on a shared device, and lets an approver say yes on someone else's screen
    pin_wrong = models.PositiveSmallIntegerField(default=0)
    pin_locked_until = models.DateTimeField(null=True)
    two_step = models.CharField(max_length=200, blank=True)  # the locked secret of their code app; empty: password only
    two_step_used = models.BigIntegerField(default=0)  # the last code that was used, so nobody can use it again
    recovery = models.JSONField(default=list)  # marks of the codes that still work once each, for when the phone is gone

    objects = StaffManager()

    USERNAME_FIELD = "username"
    EMAIL_FIELD = "email"
    REQUIRED_FIELDS = ["full_name", "role"]

    class Meta:
        ordering = ["full_name", "id"]
        constraints = [
            models.CheckConstraint(condition=Q(username=Lower("username")), name="staff_username_lower"),
            models.UniqueConstraint(fields=["role"], condition=Q(role=Role.OWNER), name="staff_single_owner"),
            models.CheckConstraint(condition=Q(role__in=Role.values), name="staff_known_role"),
        ]

    def __str__(self):
        return self.full_name

    @cached_property
    def permissions(self):
        held = RoleGrant.objects.filter(role=self.role).values_list("permission", flat=True)
        mine = {code for code in held if code in PERMISSIONS and self.role in PERMISSIONS[code].allowed}
        now = timezone.now()
        for own in self.own_rights.all():
            if own.until and own.until <= now:
                continue
            if not own.gives:
                mine.discard(own.permission)
            elif own.permission in PERMISSIONS and self.role in PERMISSIONS[own.permission].allowed:
                mine.add(own.permission)
        if self.role == Role.OWNER:
            for lent in EmergencyAccess.active().filter(owner=self):
                mine |= set(lent.permissions) & set(LENDABLE)
        return mine

    def can(self, permission):
        return permission in self.permissions

    def looks_after(self, other_role):
        return other_role in LOOKS_AFTER.get(self.role, ())


class RoleGrant(models.Model):
    role = models.CharField(max_length=20, choices=Role)
    permission = models.CharField(max_length=60)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["role", "permission"], name="role_grant_once")]


class PersonGrant(models.Model):
    """One right that one person has more, or less, than their role. The Owner decides."""

    person = models.ForeignKey(Staff, on_delete=models.CASCADE, related_name="own_rights")
    permission = models.CharField(max_length=60)
    gives = models.BooleanField()  # off: it is taken away
    until = models.DateTimeField(null=True)  # empty: until someone changes it
    reason = models.CharField(max_length=200, blank=True)

    class Meta:
        ordering = ["permission"]
        constraints = [models.UniqueConstraint(fields=["person", "permission"], name="person_grant_once")]


class SharedDevice(models.Model):
    """A tablet or computer in the restaurant on which people sign in with their PIN. A cookie on it holds the key."""

    name = models.CharField(max_length=60)
    key_hash = models.CharField(max_length=64, unique=True)
    made_by = models.ForeignKey(Staff, on_delete=models.PROTECT, related_name="+")
    made_at = models.DateTimeField(auto_now_add=True)
    used_at = models.DateTimeField(null=True)

    class Meta:
        ordering = [Lower("name"), "id"]


class EmergencyAccess(models.Model):
    """Operational permissions the Owner borrows for a few hours. It ends by itself."""

    owner = models.ForeignKey(Staff, on_delete=models.PROTECT, related_name="+")
    permissions = models.JSONField()
    reason = models.CharField(max_length=300)
    starts_at = models.DateTimeField(auto_now_add=True)
    ends_at = models.DateTimeField()

    @classmethod
    def active(cls):
        return cls.objects.filter(ends_at__gt=timezone.now())


class AuditEntry(models.Model):
    """One line of history. The database refuses to change or delete these (see migration 0002)."""

    at = models.DateTimeField(auto_now_add=True)
    actor = models.ForeignKey(Staff, null=True, on_delete=models.PROTECT, related_name="+")
    actor_name = models.CharField(max_length=120, blank=True)
    actor_role = models.CharField(max_length=20, blank=True)
    action = models.CharField(max_length=60)
    subject = models.CharField(max_length=160, blank=True)
    reason = models.CharField(max_length=300, blank=True)
    details = models.JSONField(default=dict)
    address = models.GenericIPAddressField(null=True)

    class Meta:
        ordering = ["-id"]
        indexes = [models.Index(fields=["action", "-id"]), models.Index(fields=["actor", "-id"]), models.Index(fields=["at"])]


class Attempt(models.Model):
    """A failed or costly try that we count, to slow down guessing."""

    key = models.CharField(max_length=120)
    at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [models.Index(fields=["key", "at"])]
