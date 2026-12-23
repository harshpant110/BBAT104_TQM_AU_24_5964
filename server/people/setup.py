from django.utils.crypto import salted_hmac

from .models import Staff


def is_set_up():
    return Staff.objects.filter(role="owner").exists()


def setup_code():
    """Proves that the person at the setup screen can also read the server's console.

    It comes from SECRET_KEY, so nothing has to be stored, and it is useless once an Owner exists.
    """
    digest = salted_hmac("restroflow.first-setup", "owner", algorithm="sha256").hexdigest()[:20]
    return "-".join(digest[i : i + 5] for i in range(0, 20, 5))
