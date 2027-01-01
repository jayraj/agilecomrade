"""Thin PostgREST client for the Supabase `profiles` table (service-role only)."""

import logging
from datetime import datetime, timezone
from urllib.parse import quote as urlquote

import requests

from config import settings

logger = logging.getLogger(__name__)

TABLE = "profiles"
OTP_TABLE = "auth_otps"
PREFERENCES_TABLE = "user_preferences"


class DuplicateProfileError(RuntimeError):
    """Raised when a profile with the same slug already exists."""


class SupabaseStore:
    def __init__(self, url: str = "", service_role_key: str = ""):
        self.base_url = (url or settings.supabase_url).rstrip("/")
        self.service_role_key = service_role_key or settings.supabase_service_role_key

    @property
    def enabled(self) -> bool:
        return bool(self.base_url and self.service_role_key)

    def _headers(self, prefer: str = "return=representation") -> dict:
        return {
            "apikey": self.service_role_key,
            "Authorization": f"Bearer {self.service_role_key}",
            "Prefer": prefer,
            "Content-Type": "application/json",
        }

    def _request(self, method: str, path: str, prefer: str | None = None, **kwargs):
        if not self.enabled:
            raise RuntimeError("Supabase not configured (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing)")
        url = f"{self.base_url}/rest/v1/{path}"
        headers = self._headers(prefer or "return=representation")
        # Bodyless verbs (DELETE above all) must not advertise a JSON payload:
        # a Content-Type of application/json with an empty body is rejected by
        # some PostgREST versions as PGRST123 "Empty or invalid json".
        has_payload = kwargs.get("json") is not None or kwargs.get("data") not in (None, "", b"")
        if not has_payload:
            headers.pop("Content-Type", None)
        kwargs.setdefault("headers", headers)
        kwargs["timeout"] = 30
        response = requests.request(method, url, **kwargs)
        if response.status_code >= 400:
            if response.status_code == 409:
                raise DuplicateProfileError("Profile already exists")
            raise RuntimeError(f"Supabase {method} {path} failed: HTTP {response.status_code} {response.text[:300]}")
        return response.json() if response.text else []

    def get_profile(self, slug: str) -> dict | None:
        rows = self._request("GET", f"{TABLE}?slug=eq.{urlquote(slug, safe='')}&select=*")
        return rows[0] if rows else None

    def create_profile(self, row: dict) -> dict:
        try:
            rows = self._request("POST", TABLE, json=row)
            return rows[0] if rows else row
        except RuntimeError as e:
            # Backward compat: DB may not have owner columns yet.
            if "owner_" in str(e):
                cleaned = {k:v for k,v in row.items() if not k.startswith('owner_')}
                if cleaned != row:
                    rows = self._request("POST", TABLE, json=cleaned)
                    return rows[0] if rows else cleaned
            raise

    def update_profile(self, slug: str, patch: dict) -> dict | None:
        patch = {k: v for k, v in patch.items() if v is not None}
        try:
            rows = self._request("PATCH", f"{TABLE}?slug=eq.{urlquote(slug, safe='')}", json=patch)
            return rows[0] if rows else None
        except RuntimeError as e:
            if "owner_" in str(e):
                cleaned = {k:v for k,v in patch.items() if not k.startswith('owner_')}
                if cleaned != patch:
                    rows = self._request("PATCH", f"{TABLE}?slug=eq.{urlquote(slug, safe='')}", json=cleaned)
                    return rows[0] if rows else None
            raise

    def clear_snapshot(self, slug: str):
        """Invalidate the cached snapshot so the next request re-fetches."""
        rows = self._request(
            "PATCH",
            f"{TABLE}?slug=eq.{urlquote(slug, safe='')}",
            json={"snapshot": None, "fetched_at": None},
        )
        return rows[0] if rows else None

    def delete_profile(self, slug: str) -> list[dict]:
        """Delete a profile row and return the rows PostgREST actually removed.

        `Prefer: return=representation` makes PostgREST echo the deleted rows,
        so an empty list means the filter matched nothing (row already gone,
        tenant mismatch, RLS filter) — the caller must not report that as a
        successful delete.
        """
        return self._request("DELETE", f"{TABLE}?slug=eq.{urlquote(slug, safe='')}")

    def list_profiles_by_owner(self, user_id: str = "", email: str = "") -> list[dict]:
        """Best-effort owner lookup. Returns [] if owner columns are unavailable.

        Rows are ordered newest-first with a deterministic slug tiebreaker, and
        matches by user id and by email are merged so an account whose Supabase
        user id changed (e.g. Google vs password identity) still sees the
        profiles claimed under its email.
        """
        user_id = (user_id or "").strip()
        email = (email or "").strip().lower()
        if not user_id and not email:
            return []

        order = "order=updated_at.desc,created_at.desc,slug.asc"
        rows: list[dict] = []
        seen: set[str] = set()

        def collect(column: str, value: str) -> None:
            try:
                found = self._request(
                    "GET",
                    f"{TABLE}?{column}=eq.{urlquote(value, safe='')}&select=*&{order}",
                ) or []
            except Exception:
                return
            for row in found:
                slug = str(row.get("slug") or "")
                if slug and slug not in seen:
                    seen.add(slug)
                    rows.append(row)

        if user_id:
            collect("owner_user_id", user_id)
        if email:
            collect("owner_email", email)

        # Stable ordering even if PostgREST ignores the order clause (or in tests).
        rows.sort(key=lambda row: str(row.get("slug") or ""))
        rows.sort(
            key=lambda row: str(row.get("updated_at") or row.get("created_at") or ""),
            reverse=True,
        )
        return rows

    # ------------------------------------------------------------------ #
    # Per-user preferences (active profile choice)
    # ------------------------------------------------------------------ #
    def get_active_profile(self, user_id: str) -> str | None:
        """Return the user's saved active profile slug, or None if unavailable."""
        user_id = (user_id or "").strip()
        if not user_id:
            return None
        try:
            rows = self._request(
                "GET",
                f"{PREFERENCES_TABLE}?user_id=eq.{urlquote(user_id, safe='')}&select=active_profile_slug",
            ) or []
            if rows:
                return (rows[0].get("active_profile_slug") or "").strip() or None
            return None
        except Exception:
            pass
        # Fallback for deployments where the optional user_preferences table
        # has not been migrated yet: use the shared kv_store table instead.
        try:
            rows = self._request(
                "GET",
                f"kv_store?bucket=eq.user_preferences&key=eq.{urlquote(user_id, safe='')}&select=value",
            ) or []
        except Exception:
            return None
        if not rows:
            return None
        value = rows[0].get("value")
        if isinstance(value, dict):
            return str(value.get("active_profile_slug") or "").strip() or None
        if isinstance(value, str):
            return value.strip() or None
        return None

    def set_active_profile(self, user_id: str, slug: str) -> bool:
        """Persist the user's active profile choice. Best-effort (False on failure)."""
        user_id = (user_id or "").strip()
        slug = (slug or "").strip()
        if not user_id or not slug:
            return False
        now = datetime.now(timezone.utc).isoformat()
        try:
            self._request(
                "POST",
                f"{PREFERENCES_TABLE}?on_conflict=user_id",
                json={
                    "user_id": user_id,
                    "active_profile_slug": slug,
                    "updated_at": now,
                },
                prefer="resolution=merge-duplicates,return=representation",
            )
            return True
        except Exception:
            pass
        try:
            self._request(
                "POST",
                "kv_store?on_conflict=bucket,key",
                json={
                    "bucket": "user_preferences",
                    "key": user_id,
                    "value": {"active_profile_slug": slug},
                    "updated_at": now,
                },
                prefer="resolution=merge-duplicates,return=representation",
            )
            return True
        except Exception as e:
            logger.warning("Saving active profile preference failed (ignored): %s", e)
            return False

    # ------------------------------------------------------------------ #
    # App-owned email OTP (auth_otps table)
    # ------------------------------------------------------------------ #
    def create_auth_otp(self, email: str, purpose: str, code_hash: str, expires_at: str) -> dict:
        rows = self._request(
            "POST",
            OTP_TABLE,
            json={
                "email": (email or "").strip().lower(),
                "purpose": purpose,
                "code_hash": code_hash,
                "expires_at": expires_at,
                "attempts": 0,
            },
        )
        return rows[0] if rows else {}

    def get_active_auth_otp(self, email: str, purpose: str) -> dict | None:
        path = (
            f"{OTP_TABLE}?email=eq.{urlquote((email or '').strip().lower(), safe='')}"
            f"&purpose=eq.{urlquote(purpose, safe='')}"
            "&consumed_at=is.null&order=created_at.desc&limit=1&select=*"
        )
        rows = self._request("GET", path)
        return rows[0] if rows else None

    def increment_auth_otp_attempts(self, otp_id, attempts: int) -> None:
        self._request("PATCH", f"{OTP_TABLE}?id=eq.{urlquote(str(otp_id), safe='')}", json={"attempts": attempts})

    def consume_auth_otp(self, otp_id, consumed_at: str) -> None:
        self._request("PATCH", f"{OTP_TABLE}?id=eq.{urlquote(str(otp_id), safe='')}", json={"consumed_at": consumed_at})

    def prune_auth_otps(self, older_than: str) -> None:
        """Best-effort cleanup of stale OTP rows."""
        try:
            self._request("DELETE", f"{OTP_TABLE}?created_at=lt.{urlquote(older_than, safe='')}")
        except Exception as e:
            logger.warning("Auth OTP prune failed (ignored): %s", e)

