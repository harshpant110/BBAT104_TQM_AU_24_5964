"""Storage outside this computer that speaks the S3 language: Amazon, Cloudflare R2, Backblaze, Google, MinIO and others.

Only four things are needed (put, get, look, delete), so they are signed here (AWS Signature Version 4) instead of with a large library.
"""

import hashlib
import hmac
import http.client
import urllib.error
import urllib.request
from urllib.parse import quote, urlsplit

from django.utils import timezone

EMPTY = hashlib.sha256(b"").hexdigest()


class Refused(Exception):
    """The storage said no, or did not answer. The words are for the Owner."""


REASONS = {
    301: "The region or the address does not belong to this bucket.",
    400: "The storage did not understand us. Check the address and the region.",
    403: "The storage refused these keys. Check them, the region, and that they may write to this bucket.",
    404: "There is no such bucket at this address.",
}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None  # a signature fits one address only


opener = urllib.request.build_opener(NoRedirect)


def signature(secret, day, region, text):
    key = f"AWS4{secret}".encode()
    for part in (day, region, "s3", "aws4_request"):
        key = hmac.digest(key, part.encode(), "sha256")
    return hmac.new(key, text.encode(), "sha256").hexdigest()


def headers_for(method, url, body_hash, *, region, key_id, secret, now=None):
    now = now or timezone.now()
    moment, day = f"{now:%Y%m%dT%H%M%SZ}", f"{now:%Y%m%d}"
    parts = urlsplit(url)
    signed = {"host": parts.netloc, "x-amz-content-sha256": body_hash, "x-amz-date": moment}
    names = ";".join(signed)
    asked = "\n".join([method, parts.path, parts.query, *(f"{name}:{value}" for name, value in signed.items()), "", names, body_hash])
    scope = f"{day}/{region}/s3/aws4_request"
    text = "\n".join(["AWS4-HMAC-SHA256", moment, scope, hashlib.sha256(asked.encode()).hexdigest()])
    return {
        **{name: value for name, value in signed.items() if name != "host"},
        "Authorization": f"AWS4-HMAC-SHA256 Credential={key_id}/{scope}, SignedHeaders={names}, Signature={signature(secret, day, region, text)}",
    }


def send(storage, secret, method, name, body=None, size=0, body_hash=EMPTY, seconds=20):
    """`body` may be an open file: it is sent piece by piece, however large it is."""
    path = "/".join(quote(part, safe="~") for part in (storage.bucket, *storage.folder.split("/"), name) if part)
    url = f"{storage.address.rstrip('/')}/{path}"
    headers = headers_for(method, url, body_hash, region=storage.region, key_id=storage.key_id, secret=secret)
    if body is not None:
        headers |= {"Content-Length": str(size), "Content-Type": "application/octet-stream"}
    try:
        with opener.open(urllib.request.Request(url, data=body, headers=headers, method=method), timeout=seconds) as answer:
            return answer.read(1000)
    except urllib.error.HTTPError as error:
        raise Refused(REASONS.get(error.code, f"The storage answered with error {error.code}.")) from None
    except (OSError, http.client.HTTPException, ValueError):
        raise Refused("The storage could not be reached. Check the address and the internet connection.") from None


def try_out(storage, secret):
    """Writes a small file and reads it back. Taking it away again is not needed for copies, so that may fail."""
    word = b"RestroFlow can keep its copies here."
    name = "restroflow-was-here.txt"
    send(storage, secret, "PUT", name, word, len(word), hashlib.sha256(word).hexdigest())
    if send(storage, secret, "GET", name) != word:
        raise Refused("The storage took a file but did not give the same one back.")
    try:
        send(storage, secret, "DELETE", name)
    except Refused:
        pass
