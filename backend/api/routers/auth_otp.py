"""App-owned email OTP flows: login step-up, registration, password reset.

Supabase Auth stays the password/session store; this router generates the
one-time codes, stores only their hash, and delivers them through Brevo. Codes
are single-use, TTL-bound, rate-limited, and never returned to the browser.
"""

import base64
import hashlib
import hmac
import json
import logging
import re
import secrets
import time
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Request

from api.deps import _client_ip, _error, rate_limit
from config import settings
from email_service import EmailNotConfigured, EmailSendError, send_otp_email
from services import store
import supabase_admin

logger = logging.getLogger(__name__)

router = APIRouter()

PURPOSES = {"login", "register", "reset"}
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_CODE_RE = re.compile(r"^\d{4,8}$")
_TICKET_TTL_SECONDS = 600
_PRUNE_AFTER = timedelta(days=1)


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #
def _norm_email(value) -> str:
    email = str(value or "").strip().lower()
    if not email or len(email) > 254 or not EMAIL_RE.match(email):
        return ""
    return email


def _norm_purpose(value) -> str:
    purpose = str(value or "login").strip().lower()
    return purpose if purpose in PURPOSES else ""


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(value: datetime) -> str:
    return value.astimezone(timezone.utc).isoformat()


def _parse_iso(value) -> datetime | None:
    text = str(value or "").strip()
    if not text:
        return None
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed


def _key() -> str:
    return (settings.encryption_key or "").strip()


def _code_hash(email: str, purpose: str, code: str) -> str:
    message = f"{email}|{purpose}|{code}".encode("utf-8")
    return hmac.new(_key().encode("utf-8"), message, hashlib.sha256).hexdigest()


def _sign(body: str) -> str:
    return hmac.new(_key().encode("utf-8"), body.encode("utf-8"), hashlib.sha256).hexdigest()


def issue_ticket(email: str, purpose: str) -> str:
    """Short-lived HMAC ticket proving a code was verified for this email."""
    payload = json.dumps(
        {"e": email, "p": purpose, "x": int(time.time()) + _TICKET_TTL_SECONDS},
        separators=(",", ":"),
    )
    body = base64.urlsafe_b64encode(payload.encode("utf-8")).decode("ascii").rstrip("=")
    return f"{body}.{_sign(body)}"


def parse_ticket(ticket, purpose: str) -> dict | None:
    """Validate an OTP ticket; returns {"email": ...} or None."""
    raw = str(ticket or "").strip()
    if "." not in raw:
        return None
    body, signature = raw.rsplit(".", 1)
    try:
        if not hmac.compare_digest(signature.encode("utf-8"), _sign(body).encode("utf-8")):
            return None
    except Exception:
        return None
    padded = body + "=" * (-len(body) % 4)
    try:
        data = json.loads(base64.urlsafe_b64decode(padded.encode("ascii")))
    except Exception:
        return None
    if not isinstance(data, dict) or data.get("p") != purpose:
        return None
    if int(data.get("x") or 0) < int(time.time()):
        return None
    email = _norm_email(data.get("e"))
    return {"email": email} if email else None


def _ready() -> bool:
    """OTP storage + ticket signing need the app encryption key."""
    return bool(_key()) and store.enabled


# --------------------------------------------------------------------------- #
# Endpoints
# --------------------------------------------------------------------------- #
@router.post("/api/auth/otp/send")
def send_otp(request: Request, body: dict):
    body = body or {}
    email = _norm_email(body.get("email"))
    purpose = _norm_purpose(body.get("purpose"))
    if not email:
        return _error("Enter a valid email address", 400)
    if not purpose:
        return _error("Unsupported verification purpose", 400)
    if not _ready():
        return _error("Email verification is not configured", 503)

    ip = _client_ip(request)
    for key, limit, window in (
        (f"otp-cooldown:{purpose}:{email}", 1, max(1, settings.otp_resend_seconds)),
        (f"otp-send-email:{email}", 5, 3600),
        (f"otp-send-ip:{ip}", 20, 3600),
    ):
        blocked = rate_limit(key, limit, window)
        if blocked:
            return blocked

    if purpose in {"reset", "register"}:
        try:
            existing = supabase_admin.get_user_by_email(email)
        except supabase_admin.AdminNotConfigured:
            return _error("Auth service is not configured", 503)
        except Exception as e:
            logger.error("Supabase user lookup failed: %s", e)
            return _error("Auth service unavailable", 503)
        if purpose == "register" and existing:
            return _error("An account with this email already exists. Try logging in.", 409)
        if purpose == "reset" and not existing:
            # Do not reveal whether the account exists.
            return {"status": "ok", "detail": "If an account exists, a code was sent."}

    code = f"{secrets.randbelow(1_000_000):06d}"
    now = _now()
    row = {}
    try:
        store.prune_auth_otps(_iso(now - _PRUNE_AFTER))
        row = store.create_auth_otp(
            email,
            purpose,
            _code_hash(email, purpose, code),
            _iso(now + timedelta(seconds=settings.otp_ttl_seconds)),
        )
    except Exception as e:
        logger.error("Auth OTP storage failed: %s", e)
        return _error("Email verification is temporarily unavailable. Please try again later.", 503)

    def _discard() -> None:
        """Burn the code when delivery fails so no valid-but-undelivered row lingers."""
        try:
            if row.get("id") is not None:
                store.consume_auth_otp(row["id"], _iso(_now()))
        except Exception as e:
            logger.warning("Auth OTP cleanup failed (ignored): %s", e)

    try:
        send_otp_email(email, code, purpose, ttl_minutes=max(1, settings.otp_ttl_seconds // 60))
    except EmailNotConfigured:
        _discard()
        return _error("Email service is not configured", 503)
    except EmailSendError as e:
        logger.error("OTP email failed: %s", e)
        _discard()
        return _error("Could not send the code email. Try again.", 502)

    return {"status": "ok", "detail": "A one-time code was sent to your email."}


@router.post("/api/auth/otp/verify")
def verify_otp(request: Request, body: dict):
    body = body or {}
    email = _norm_email(body.get("email"))
    purpose = _norm_purpose(body.get("purpose"))
    code = str(body.get("code") or "").strip()
    if not email or not purpose or not _CODE_RE.match(code):
        return _error("Invalid or expired code", 400)
    if not _ready():
        return _error("Email verification is not configured", 503)

    ip = _client_ip(request)
    for key, limit, window in (
        (f"otp-verify-email:{email}", 10, 600),
        (f"otp-verify-ip:{ip}", 30, 600),
    ):
        blocked = rate_limit(key, limit, window)
        if blocked:
            return blocked

    try:
        row = store.get_active_auth_otp(email, purpose)
    except Exception as e:
        logger.error("Auth OTP lookup failed: %s", e)
        return _error("Auth storage unavailable", 503)

    if not row:
        return _error("Invalid or expired code", 400)

    attempts = int(row.get("attempts") or 0)
    if attempts >= settings.otp_max_attempts:
        return _error("Too many attempts. Request a new code.", 429)

    expires_at = _parse_iso(row.get("expires_at"))
    if not expires_at or expires_at <= _now():
        return _error("Invalid or expired code", 400)

    if not hmac.compare_digest(str(row.get("code_hash") or ""), _code_hash(email, purpose, code)):
        try:
            store.increment_auth_otp_attempts(row.get("id"), attempts + 1)
        except Exception as e:
            logger.warning("Auth OTP attempt counter failed (ignored): %s", e)
        return _error("Invalid or expired code", 400)

    try:
        store.consume_auth_otp(row.get("id"), _iso(_now()))
    except Exception as e:
        logger.error("Auth OTP consume failed: %s", e)
        return _error("Auth storage unavailable", 503)

    return {"status": "ok", "ticket": issue_ticket(email, purpose)}


@router.post("/api/auth/register/complete")
def register_complete(body: dict):
    body = body or {}
    data = parse_ticket(body.get("ticket"), "register")
    if not data:
        return _error("Verification expired. Request a new code.", 400)
    password = str(body.get("password") or "")
    if len(password) < 8:
        return _error("Password must be at least 8 characters.", 400)
    name = str(body.get("name") or "").strip()[:80]

    try:
        user = supabase_admin.create_user(data["email"], password, name)
    except supabase_admin.AdminNotConfigured:
        return _error("Auth service is not configured", 503)
    except supabase_admin.UserExistsError:
        return _error("An account with this email already exists. Try logging in.", 409)
    except Exception as e:
        logger.error("Supabase user creation failed: %s", e)
        return _error("Could not create the account. Try again.", 502)

    return {"status": "ok", "user_id": (user or {}).get("id")}


@router.post("/api/auth/reset/complete")
def reset_complete(body: dict):
    body = body or {}
    data = parse_ticket(body.get("ticket"), "reset")
    if not data:
        return _error("Verification expired. Request a new code.", 400)
    new_password = str(body.get("new_password") or "")
    if len(new_password) < 8:
        return _error("Password must be at least 8 characters.", 400)

    try:
        user = supabase_admin.get_user_by_email(data["email"])
        if not user or not user.get("id"):
            return _error("Could not reset the password. Request a new code.", 400)
        supabase_admin.update_password(user["id"], new_password)
    except supabase_admin.AdminNotConfigured:
        return _error("Auth service is not configured", 503)
    except Exception as e:
        logger.error("Supabase password reset failed: %s", e)
        return _error("Could not reset the password. Try again.", 502)

    return {"status": "ok"}
