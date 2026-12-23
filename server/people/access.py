"""The two gates every API call passes: who are you, and are you allowed."""

from ninja.errors import HttpError


class Problem(HttpError):
    """An expected failure, with a code the screens can act on and a sentence people can read."""

    def __init__(self, status, code, message, fields=None):
        super().__init__(status, message)
        self.code = code
        self.fields = fields or {}


class SignedIn:
    def __init__(self, *any_of, with_temporary_password=False):
        self.any_of = any_of
        self.with_temporary_password = with_temporary_password

    def __call__(self, request):
        user = request.user
        if not user.is_authenticated:
            return None
        if user.must_change_password and not self.with_temporary_password:
            raise Problem(403, "change_password_first", "Choose your own password before you continue.")
        if self.any_of and not any(user.can(permission) for permission in self.any_of):
            raise Problem(403, "not_allowed", "Your role does not allow this.")
        return user


def needs(*any_of):
    from .permissions import PERMISSIONS

    assert any_of and set(any_of) <= set(PERMISSIONS), any_of
    return SignedIn(*any_of)
