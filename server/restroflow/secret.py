"""Things we must be able to read again, such as the keys of a payment provider, stand locked in the database."""

import base64
import hashlib

from cryptography.fernet import Fernet, InvalidToken
from django.conf import settings


def box(name):
    """Locked with SECRET_KEY, so a copy of the database alone does not give anything away. Each use has its own lock."""
    return Fernet(base64.urlsafe_b64encode(hashlib.sha256(f"restroflow.{name}".encode() + settings.SECRET_KEY.encode()).digest()))


def locked(name, text):
    return box(name).encrypt(text.encode()).decode()


def opened(name, text):
    """None when SECRET_KEY was changed in the meantime."""
    try:
        return box(name).decrypt(text.encode()).decode()
    except InvalidToken:
        return None
