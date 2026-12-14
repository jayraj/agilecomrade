"""Supabase Auth admin operations (service-role only, server side).

Used by app-owned registration and password reset so the browser never needs
the service key: accounts are created only after the emailed OTP is verified,
and a forgotten password is replaced through the admin API instead of a
Supabase recovery email.
"""

import logging
from urllib.parse import quote

import requests

from config import settings

logger = logging.getLogger(__name__)

_TIMEOUT = 20
_MAX_PAGES = 10
_PER_PAGE = 200


class AdminNotConfigured(RuntimeError):
    """Raised when SUPABASE_URL / service key are missing."""


class AdminError(RuntimeError):
    """Raised when the Supabase Auth admin API returns an error."""


class UserExistsError(RuntimeError):
    """Raised when creating an account whose email is already registered."""


def configured() -> bool:
    return bool((settings.supabase_url or "").strip() and (settings.supabase_service_role_key or "").strip())


def _base() -> str:
    return (settings.supabase_url or "").strip().rstrip("/")


def _headers() -> dict:
    key = (settings.supabase_service_role_key or "").strip()
    return {
        "apikey": key,
        "Authorization": f"Bearer {key}",
        "Content-Type": "application/json",
    }


def _request(method: str, path: str, *, json: dict | None = None):
    if not configured():
        raise AdminNotConfigured("Supabase Auth admin is not configured")
    response = requests.request(
        method,
        f"{_base()}{path}",
        headers=_headers(),
        json=json,
        timeout=_TIMEOUT,
    )
    if response.status_code >= 400:
        raise AdminError(f"Supabase admin {method} {path} failed: HTTP {response.status_code} {response.text[:200]}")
    return response.json() if response.text else None


def get_user_by_email(email: str) -> dict | None:
    """Return the Supabase Auth user for ``email``, or None."""
    wanted = (email or "").strip().lower()
    if not wanted:
        return None
    # Fast path: GoTrue supports an exact-match `filter` query param.
    try:
        data = _request("GET", f"/auth/v1/admin/users?filter={quote(wanted, safe='')}")
        users = (data or {}).get("users") or []
        for user in users:
            if (user.get("email") or "").strip().lower() == wanted:
                return user
    except AdminError as e:
        logger.warning("Admin email filter lookup failed, falling back to paging: %s", e)

    # Fallback for older GoTrue builds: page through users.
    for page in range(1, _MAX_PAGES + 1):
        data = _request("GET", f"/auth/v1/admin/users?page={page}&per_page={_PER_PAGE}")
        users = (data or {}).get("users") or []
        if not users:
            return None
        for user in users:
            if (user.get("email") or "").strip().lower() == wanted:
                return user
        if len(users) < _PER_PAGE:
            return None
    return None


def create_user(email: str, password: str, name: str = "") -> dict:
    """Create a confirmed Supabase Auth user (email ownership proven by OTP)."""
    payload: dict = {
        "email": (email or "").strip().lower(),
        "password": password,
        "email_confirm": True,
    }
    if name:
        payload["user_metadata"] = {"full_name": name}
    try:
        return _request("POST", "/auth/v1/admin/users", json=payload) or {}
    except AdminError as e:
        text = str(e).lower()
        if "already" in text or "exists" in text or "422" in text:
            raise UserExistsError("An account with this email already exists") from e
        raise


def update_password(user_id: str, new_password: str) -> dict:
    return _request(
        "PUT",
        f"/auth/v1/admin/users/{quote((user_id or '').strip(), safe='')}",
        json={"password": new_password},
    ) or {}
