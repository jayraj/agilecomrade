"""Shared request dependencies: error envelope, client IP, rate limiting, auth."""

import hmac
import logging
from urllib.parse import quote as urlquote

from fastapi import Request
from fastapi.responses import JSONResponse

from crypto import sha256_hex
from services import store
from state import get_backend
from validation import validate_slug

logger = logging.getLogger(__name__)

# Reject oversized request bodies before a route buffers them. This is a cheap
# Content-Length guard; chunked bodies without a length are not covered.
_MAX_BODY_BYTES = 1_000_000

# HTTP verbs that mutate state; "viewer" members are read-only for these.
WRITE_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})


def rate_limit(key: str, max_requests: int, window_seconds: int):
    """Returns None if allowed, or a JSONResponse with 429 if over the limit."""
    if get_backend().check_rate(key, max_requests, window_seconds):
        return None
    return _error("Too many requests. Please try again later.", 429)


def _error(message: str, status_code: int = 400) -> JSONResponse:
    """Uniform error envelope: {"status": "error", "error": message}."""
    return JSONResponse({"status": "error", "error": message}, status_code=status_code)


def _client_ip(request: Request) -> str:
    """Real client IP, honouring the proxy headers Vercel sets.

    Falling back to request.client.host would bucket every user under the
    proxy's IP, making IP-based rate limits useless in production.
    """
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        return forwarded.split(",")[0].strip()
    real = request.headers.get("x-real-ip", "").strip()
    if real:
        return real
    return request.client.host if request.client else "unknown"


def _normalize_role(value, default: str = "admin") -> str:
    role = str(value or default).strip().lower()
    return role if role in {"admin", "manager", "viewer"} else default


def _role_for_row(row: dict) -> str:
    return _normalize_role(row.get("access_role"), "admin")


def _member_for_token(row: dict, token: str):
    snap = row.get("snapshot") or {}
    members = snap.get("workspace_members") or []
    token_hash = sha256_hex(token)
    for m in members:
        if m.get("revoked_at"):
            continue
        if hmac.compare_digest((m.get("token_hash") or ""), token_hash):
            return m
    return None


def _supabase_user_from_bearer(request: Request) -> dict | None:
    auth = (request.headers.get("Authorization") or "").strip()
    if not auth.lower().startswith("bearer "):
        return None
    token = auth[7:].strip()
    if not token:
        return None
    # Verify token via Supabase Auth API (works without JWT secret; uses service key).
    try:
        from config import settings
        if not settings.supabase_url or not settings.supabase_service_role_key:
            return None
        import requests as _req
        resp = _req.get(
            f"{settings.supabase_url.rstrip('/')}/auth/v1/user",
            headers={
                "apikey": settings.supabase_service_role_key,
                "Authorization": f"Bearer {token}",
            },
            timeout=10,
        )
        if resp.status_code != 200:
            return None
        data = resp.json() or {}
        user_id = (data.get("id") or "").strip()
        email = (data.get("email") or "").strip().lower()
        if not user_id and not email:
            return None
        return {"id": user_id, "email": email}
    except Exception:
        return None


def _owns_profile(row: dict, user: dict) -> bool:
    uid = (user or {}).get("id") or ""
    email = ((user or {}).get("email") or "").strip().lower()
    row_uid = (row.get("owner_user_id") or "").strip()
    row_email = (row.get("owner_email") or "").strip().lower()
    if uid and row_uid and hmac.compare_digest(row_uid, uid):
        return True
    if email and row_email and hmac.compare_digest(row_email, email):
        return True
    # Legacy migration convenience: if profile has no owner yet but row email matches Jira profile email,
    # do NOT auto-own (unsafe). Explicit claim is required.
    return False


def _auth(request: Request, *, require_write: bool | None = None):
    """Resolve profile from X-SRR-Profile + (X-SRR-Token or Supabase JWT bearer).

    Accepted credentials (backward compatible):
    - X-SRR-Token profile token (legacy/admin path)
    - X-SRR-Token workspace member token (if present in snapshot)
    - Authorization: Bearer <Supabase access token> for a logged-in owner of the profile
    Returns (profile_row, None) on success or (None, JSONResponse) on failure.
    Always responds 401 on failure so invalid slugs cannot be enumerated.
    """
    slug = (request.headers.get("X-SRR-Profile") or "").strip()
    token = (request.headers.get("X-SRR-Token") or "").strip()
    supa_user = _supabase_user_from_bearer(request)
    if not slug or not validate_slug(slug):
        return None, _error("Invalid credentials", 401)
    if not ((token and len(token) >= 16) or supa_user):
        return None, _error("Invalid credentials", 401)
    try:
        row = store.get_profile(urlquote(slug, safe=""))
    except Exception as e:
        logger.error(f"Supabase lookup failed for {slug}: {e}")
        return None, _error("Storage unavailable", 503)

    if not row:
        return None, _error("Invalid credentials", 401)

    member = None
    auth_type = None
    role = _role_for_row(row)
    if token and len(token) >= 16 and hmac.compare_digest(row.get("access_token_hash", ""), sha256_hex(token)):
        role = _role_for_row(row)
        auth_type = "profile_token"
    elif token and len(token) >= 16 and (member := _member_for_token(row, token)):
        role = _normalize_role(member.get("role"), "viewer")
        auth_type = "member_token"
    elif supa_user and _owns_profile(row, supa_user):
        role = _role_for_row(row)  # owner gets profile role (default admin)
        auth_type = "supabase_jwt"
    else:
        return None, _error("Invalid credentials", 401)

    row["role"] = role
    row["actor"] = {
        "type": auth_type,
        "id": (member or {}).get("id") or (supa_user or {}).get("id"),
        "name": (member or {}).get("name") or ("Profile token" if auth_type == "profile_token" else "Owner"),
        "email": (member or {}).get("email") or (supa_user or {}).get("email"),
        "role": role,
    }
    needs_write = request.method.upper() in WRITE_METHODS if require_write is None else require_write
    if needs_write and role == "viewer":
        return None, _error("Viewer role is read-only", 403)

    return row, None
