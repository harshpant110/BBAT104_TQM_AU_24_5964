"""Settings. Everything that differs between machines comes from the environment (see .env.example)."""

import os
import re
import sys
from pathlib import Path
from urllib.parse import urlsplit

from django.core.exceptions import ImproperlyConfigured
from django.utils.csp import CSP

BASE_DIR = Path(__file__).resolve().parent.parent


def env(name, default=None):
    value = os.environ.get(name, "").strip() or default
    if value is None:
        raise ImproperlyConfigured(f"Set {name} in .env")
    return value


SECRET_KEY = env("SECRET_KEY")
if len(SECRET_KEY) < 50:
    raise ImproperlyConfigured("SECRET_KEY must be at least 50 characters. Make one with: openssl rand -hex 32")

DEBUG = env("DEBUG", "no") == "yes"
BACKUP_FOLDER = env("BACKUP_FOLDER", "/backups")

# The address people type. An https:// address switches on every HTTPS-only protection below.
PUBLIC_URL = env("PUBLIC_URL", "http://localhost:8000").rstrip("/")
HTTPS = PUBLIC_URL.startswith("https://")
ALLOWED_HOSTS = [urlsplit(PUBLIC_URL).hostname, "localhost", "127.0.0.1", *env("EXTRA_HOSTS", "").replace(",", " ").split()]
CSRF_TRUSTED_ORIGINS = [PUBLIC_URL]
# Only true when our own reverse proxy is in front; otherwise a visitor could fake their address.
BEHIND_PROXY = env("BEHIND_PROXY", "no") == "yes"
if BEHIND_PROXY:
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")

INSTALLED_APPS = [
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "whitenoise.runserver_nostatic",
    "django.contrib.staticfiles",
    "people",
    "restaurant",
    "service",
    "guests",
    "stock",
    "money",
    "staffing",
    "regulars",
    "books",
    "reports",
    "devices",
    "office",
    "connections",
    "phones",
    "offline",
    "demo",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.middleware.csp.ContentSecurityPolicyMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "people.tabs.TabMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "people.middleware.StrictCsrfMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "people.middleware.SessionLimitMiddleware",
    "phones.gate.PhoneMiddleware",
    "restroflow.pulse.PulseMiddleware",
    "offline.once.OnceMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

SILENCED_SYSTEM_CHECKS = [
    "security.W003",  # StrictCsrfMiddleware above is Django's CSRF check without its exemptions
    "security.W005",  # HSTS for subdomains and browser preload would bind other sites on the restaurant's domain
    "security.W021",
]

ROOT_URLCONF = "restroflow.urls"
WSGI_APPLICATION = "restroflow.wsgi.application"
TEMPLATES = [{"BACKEND": "django.template.backends.django.DjangoTemplates", "APP_DIRS": True}]

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": env("POSTGRES_DB", "restroflow"),
        "USER": env("POSTGRES_USER", "restroflow"),
        "PASSWORD": env("POSTGRES_PASSWORD"),
        "HOST": env("POSTGRES_HOST", "localhost"),
        "PORT": env("POSTGRES_PORT", "5432"),
        "CONN_MAX_AGE": int(env("POSTGRES_KEEP_OPEN", "60")),  # the walkthroughs use 0: their server starts a thread for each browser connection
        "CONN_HEALTH_CHECKS": True,
    }
}

AUTH_USER_MODEL = "people.Staff"
AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator", "OPTIONS": {"min_length": 10}},
    {
        "NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator",
        "OPTIONS": {"user_attributes": ("username", "full_name", "email")},
    },
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]
if "test" in sys.argv:
    PASSWORD_HASHERS = ["django.contrib.auth.hashers.MD5PasswordHasher"]  # tests only: the real one is slow on purpose
PASSWORD_RESET_TIMEOUT = 60 * 60

# A session ends after this long without use, and after 12 hours whatever happens.
SESSION_IDLE_SECONDS = int(env("SESSION_IDLE_MINUTES", "30")) * 60
SESSION_COOKIE_AGE = 12 * 60 * 60
SESSION_COOKIE_NAME = "rf_session"
SESSION_COOKIE_SAMESITE = "Lax"
CSRF_COOKIE_NAME = "rf_csrf"
SESSION_COOKIE_SECURE = CSRF_COOKIE_SECURE = SECURE_SSL_REDIRECT = HTTPS
SECURE_REDIRECT_EXEMPT = [r"^health$"]
SECURE_HSTS_SECONDS = 30 * 24 * 60 * 60 if HTTPS else 0
SECURE_REFERRER_POLICY = "same-origin"
X_FRAME_OPTIONS = "DENY"
SECURE_CSP = {
    "default-src": [CSP.SELF],
    "img-src": [CSP.SELF, "data:", "blob:"],
    "object-src": [CSP.NONE],
    "base-uri": [CSP.NONE],
    "form-action": [CSP.SELF],
    "frame-ancestors": [CSP.NONE],
}
DATA_UPLOAD_MAX_MEMORY_SIZE = 1024 * 1024

# Password reset by email is offered only when a mail server is set.
EMAIL_HOST = env("EMAIL_HOST", "")
EMAIL_PORT = int(env("EMAIL_PORT", "587"))
EMAIL_HOST_USER = env("EMAIL_USER", "")
EMAIL_HOST_PASSWORD = env("EMAIL_PASSWORD", "")
EMAIL_USE_TLS = env("EMAIL_TLS", "yes") == "yes"
EMAIL_TIMEOUT = 10
DEFAULT_FROM_EMAIL = env("EMAIL_FROM", EMAIL_HOST_USER or "restroflow@localhost")

# For a demo only: test payments count as paid, and there is a pretend provider. Never switch this on for a real restaurant.
PRACTICE_PAYMENTS = env("PRACTICE_PAYMENTS", "no") == "yes"

LANGUAGE_CODE = "en-in"
TIME_ZONE = env("TIME_ZONE", "Asia/Kolkata")
USE_TZ = True

STATIC_URL = "/static/"
STATIC_ROOT = BASE_DIR / "collected"
STATICFILES_DIRS = [BASE_DIR / "webapp"] if (BASE_DIR / "webapp").exists() else []


def WHITENOISE_IMMUTABLE_FILE_TEST(path, url):
    """Vite and curated menu photos put a content hash in these names, so browsers may keep them for good."""
    return bool(re.match(r"^/static/(?:app/assets|menu)/.+-[\w-]{8}\.\w+$", url))


LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "handlers": {"console": {"class": "logging.StreamHandler"}, "owner": {"class": "restroflow.faults.TellOwner", "level": "ERROR"}},
    "root": {"handlers": ["console"] if "test" in sys.argv else ["console", "owner"], "level": "INFO"},
}
