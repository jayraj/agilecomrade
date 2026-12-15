"""Optional env-gated demo login.

Signs into a pre-provisioned Supabase user (server-side password grant) and
returns a normal Supabase session so the frontend can store it like a regular
login. This bypasses email OTP for the demo account only; real-user auth is
unchanged. Credentials never leave the server and the endpoint is disabled by
default.
"""

import logging

import requests
from fastapi import APIRouter, Request

from api.deps import _client_ip, _error, rate_limit
from config import settings

logger = logging.getLogger(__name__)

router = APIRouter()


def _demo_configured() -> bool:
    return bool(
        settings.demo_login_enabled
        and (settings.demo_user_email or "").strip()
        and (settings.demo_user_password or "").strip()
        and (settings.supabase_url or "").strip()
        and (settings.supabase_service_role_key or "").strip()
    )


@router.post("/api/auth/demo-login")
def demo_login(request: Request):
    # 404 (not 403) when disabled so the feature is invisible unless configured.
    if not _demo_configured():
        return _error("Demo login is not available", 404)

    limited = rate_limit(f"demo-login:{_client_ip(request)}", max_requests=10, window_seconds=300)
    if limited:
        return limited

    demo_email = (settings.demo_user_email or "").strip().lower()
    base = (settings.supabase_url or "").strip().rstrip("/")
    key = (settings.supabase_service_role_key or "").strip()

    try:
        resp = requests.post(
            f"{base}/auth/v1/token?grant_type=password",
            headers={
                "apikey": key,
                "Content-Type": "application/json",
            },
            json={"email": demo_email, "password": settings.demo_user_password},
            timeout=15,
        )
    except Exception:
        return _error("Demo login is temporarily unavailable. Please try again.", 503)

    if resp.status_code >= 400:
        # Do not leak whether the demo account exists or why auth failed.
        logger.warning("Demo login failed (status=%s)", resp.status_code)
        return _error("Demo login is unavailable right now.", 401)

    data = resp.json() if resp.text else {}
    access_token = data.get("access_token")
    if not access_token:
        logger.warning("Demo login returned no access token")
        return _error("Demo login is unavailable right now.", 502)

    user = data.get("user") or {}
    # Defense in depth: only ever return a session for the configured demo user.
    user_email = str(user.get("email") or "").strip().lower()
    if user_email and user_email != demo_email:
        logger.warning("Demo login resolved unexpected user")
        return _error("Demo login is unavailable right now.", 401)

    return {
        "status": "ok",
        "session": {
            "access_token": access_token,
            "refresh_token": data.get("refresh_token"),
            "expires_at": data.get("expires_at"),
            "user": {
                "id": user.get("id"),
                "email": user.get("email") or demo_email,
            },
        },
    }
