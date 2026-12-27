"""Messages to phones, through the services that the makers of the browsers run (Web Push).

Those services only pass on: the message is encrypted for the one browser that asked for it (RFC 8291), and signed with our key (RFC 8292).
"""

import base64
import json
import logging
import os
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from functools import lru_cache
from urllib.parse import urlsplit

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from django.conf import settings
from django.utils import timezone

from connections.messages import NotThere, send
from money.alerts import alerts_for
from office.models import Note
from office.notes import note_down
from people.models import Staff
from restaurant.models import Restaurant
from restroflow.clock import each
from restroflow.secret import locked, opened

from .models import Phone, SenderKey

log = logging.getLogger("phones")
LOCK, CURVE, AT_ONCE = "phones", ec.SECP256R1(), 8
WORTH_TELLING = timedelta(minutes=10)  # older news does not make a phone ring


def text(raw):
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def raw(value):
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def point(key):
    return key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)


def sender_key():
    """Our own key. A new one when SECRET_KEY was changed; then each phone asks again by itself."""
    row = SenderKey.objects.filter(pk=1).first()
    secret = row and opened(LOCK, row.secret)
    if not secret:
        new = locked(LOCK, text(ec.generate_private_key(CURVE).private_numbers().private_value.to_bytes(32)))
        row, made = SenderKey.objects.get_or_create(pk=1, defaults={"secret": new})
        if not made and not opened(LOCK, row.secret):
            row.secret = new
            row.save()
        secret = opened(LOCK, row.secret)
    return ec.derive_private_key(int.from_bytes(raw(secret)), CURVE)


def derived(secret, salt, info, length):
    return HKDF(hashes.SHA256(), length, salt, info).derive(secret)


def encrypted(message, p256dh, auth, own=None, salt=None):
    """`own` and `salt` are new for each message; only the test brings them along."""
    own, salt, theirs = own or ec.generate_private_key(CURVE), salt or os.urandom(16), raw(p256dh)
    shared = own.exchange(ec.ECDH(), ec.EllipticCurvePublicKey.from_encoded_point(CURVE, theirs))
    secret = derived(shared, raw(auth), b"WebPush: info\0" + theirs + point(own), 32)
    key, nonce = derived(secret, salt, b"Content-Encoding: aes128gcm\0", 16), derived(secret, salt, b"Content-Encoding: nonce\0", 12)
    return salt + (4096).to_bytes(4) + bytes([65]) + point(own) + AESGCM(key).encrypt(nonce, message + b"\x02", None)


def signed(endpoint, key):
    """Says to the service whose message this is. The same words for an hour: Apple turns away who signs anew for each message."""
    where, hour = urlsplit(endpoint), 60 * 60
    return signed_for(f"{where.scheme}://{where.netloc}", (int(time.time()) // hour + 12) * hour, key.private_numbers().private_value)


@lru_cache(maxsize=32)
def signed_for(service, until, number):
    key = ec.derive_private_key(number, CURVE)
    said = [{"typ": "JWT", "alg": "ES256"}, {"aud": service, "exp": until, "sub": settings.PUBLIC_URL}]
    body = ".".join(text(json.dumps(one, separators=(",", ":")).encode()) for one in said)
    r, s = decode_dss_signature(key.sign(body.encode(), ec.ECDSA(hashes.SHA256())))
    return f"vapid t={body}.{text(r.to_bytes(32) + s.to_bytes(32))}, k={text(point(key))}"


def push(phone, key, title, body, to, tag):
    """What the service of its browser answered, or 0 when nobody did."""
    message = json.dumps({"title": title, "body": body[:400], "to": to, "tag": tag, "who": phone.person_id}, ensure_ascii=False).encode()
    headers = {
        "TTL": "600",
        "Urgency": "high",
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        "Authorization": signed(phone.endpoint, key),
    }
    try:
        return send(phone.endpoint, headers, encrypted(message, phone.p256dh, phone.auth))
    except NotThere as problem:
        log.warning("Phone %s: %s", phone.pk, problem)
        return 0


def deliver(messages):
    """Each of (phone, title, body, to, tag). How many arrived. A phone that took the app away is not asked again."""
    key, count = sender_key(), 0
    with ThreadPoolExecutor(AT_ONCE) as pool:
        for (phone, *_), status in zip(messages, pool.map(lambda one: push(one[0], key, *one[1:]), messages), strict=True):
            count += 200 <= status < 300
            if status in (404, 410):
                Phone.objects.filter(pk=phone.pk, endpoint=phone.endpoint).update(endpoint="")
            elif status >= 300:
                log.warning("Phone %s: answered with %s", phone.pk, status)
    return count


def listening():
    """The phones that want messages, by person."""
    found = {}
    for phone in (
        Phone.objects.filter(blocked_at=None, person__is_active=True, person__must_change_password=False).exclude(endpoint="").select_related("person")
    ):
        if phone.proof == phone.person.get_session_auth_hash():
            found.setdefault(phone.person, []).append(phone)
    return found


def tell_phones():
    """Each new note goes once to every phone on which that person wants messages. How many arrived."""
    phones, now, messages = {person.pk: (person, own) for person, own in listening().items()}, timezone.now(), []

    def look_for(person_id):
        person, own = phones[person_id]
        note_down(person, alerts_for(person), tickets=True)
        for note in Note.objects.filter(person=person, is_sent=False, read_at=None, at__gt=now - WORTH_TELLING).order_by("id"):
            # Marked first: one that got lost is better than a phone that rings again and again.
            if Note.objects.filter(pk=note.pk, is_sent=False).update(is_sent=True):
                messages.extend((phone, Restaurant.current().name, note.text, note.to, note.key) for phone in own)

    each(Staff.objects.filter(pk__in=phones), look_for)
    return deliver(messages) if messages else 0
