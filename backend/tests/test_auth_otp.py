"""Tests for the app-owned email OTP flows (send / verify / register / reset)."""

import os
import sys
import uuid
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import pytest
from fastapi.testclient import TestClient

import main as app
from api.routers import auth_otp
from config import settings
from services import store
from state import reset_backend


class FakeOtpStore:
    def __init__(self) -> None:
        self.rows: list[dict] = []
        self._next_id = 1

    def create_auth_otp(self, email: str, purpose: str, code_hash: str, expires_at: str) -> dict:
        row = {
            "id": self._next_id,
            "email": email,
            "purpose": purpose,
            "code_hash": code_hash,
            "expires_at": expires_at,
            "attempts": 0,
            "consumed_at": None,
        }
        self._next_id += 1
        self.rows.append(row)
        return row

    def get_active_auth_otp(self, email: str, purpose: str) -> dict | None:
        for row in reversed(self.rows):
            if row["email"] == email and row["purpose"] == purpose and not row["consumed_at"]:
                return row
        return None

    def increment_auth_otp_attempts(self, otp_id, attempts: int) -> None:
        for row in self.rows:
            if row["id"] == otp_id:
                row["attempts"] = attempts

    def consume_auth_otp(self, otp_id, consumed_at: str) -> None:
        for row in self.rows:
            if row["id"] == otp_id:
                row["consumed_at"] = consumed_at

    def prune_auth_otps(self, older_than: str) -> None:
        return None


@pytest.fixture()
def auth_env(monkeypatch):
    reset_backend()
    monkeypatch.setattr(settings, "encryption_key", "test-encryption-key")
    monkeypatch.setattr(settings, "otp_ttl_seconds", 600)
    monkeypatch.setattr(settings, "otp_max_attempts", 3)
    monkeypatch.setattr(settings, "otp_resend_seconds", 60)
    monkeypatch.setattr(auth_otp, "_ready", lambda: True)

    fake_store = FakeOtpStore()
    for name in (
        "create_auth_otp",
        "get_active_auth_otp",
        "increment_auth_otp_attempts",
        "consume_auth_otp",
        "prune_auth_otps",
    ):
        monkeypatch.setattr(store, name, getattr(fake_store, name))

    sent: dict = {}

    def fake_send(to, code, purpose, ttl_minutes=10):
        sent.update({"to": to, "code": code, "purpose": purpose})

    monkeypatch.setattr(auth_otp, "send_otp_email", fake_send)
    monkeypatch.setattr(auth_otp.supabase_admin, "get_user_by_email", lambda email: None)

    return {"client": TestClient(app.app), "store": fake_store, "sent": sent}


def _email() -> str:
    return f"otp-{uuid.uuid4().hex[:10]}@example.com"


def _headers() -> dict:
    # Unique client IP per test so the hourly IP budget never overflows.
    return {"x-forwarded-for": f"203.0.113.{uuid.uuid4().int % 250}"}


def _send(client, email: str, purpose: str = "login"):
    return client.post("/api/auth/otp/send", json={"email": email, "purpose": purpose}, headers=_headers())


def test_login_send_then_verify_returns_ticket(auth_env) -> None:
    client, sent = auth_env["client"], auth_env["sent"]
    email = _email()

    response = _send(client, email, "login")
    assert response.status_code == 200
    assert sent["purpose"] == "login"
    assert len(sent["code"]) == 6

    verified = client.post(
        "/api/auth/otp/verify",
        json={"email": email, "purpose": "login", "code": sent["code"]},
        headers=_headers(),
    )
    assert verified.status_code == 200
    ticket = verified.json()["ticket"]
    assert auth_otp.parse_ticket(ticket, "login") == {"email": email}

    # Codes are single-use.
    replay = client.post(
        "/api/auth/otp/verify",
        json={"email": email, "purpose": "login", "code": sent["code"]},
        headers=_headers(),
    )
    assert replay.status_code == 400


def test_wrong_code_counts_attempts_then_locks(auth_env) -> None:
    client, sent = auth_env["client"], auth_env["sent"]
    email = _email()
    assert _send(client, email, "login").status_code == 200

    for attempt in range(settings.otp_max_attempts):
        wrong = client.post(
            "/api/auth/otp/verify",
            json={"email": email, "purpose": "login", "code": "000000"},
            headers=_headers(),
        )
        assert wrong.status_code == 400, attempt

    locked = client.post(
        "/api/auth/otp/verify",
        json={"email": email, "purpose": "login", "code": sent["code"]},
        headers=_headers(),
    )
    assert locked.status_code == 429


def test_failed_email_send_discards_the_code(auth_env, monkeypatch) -> None:
    client, fake_store = auth_env["client"], auth_env["store"]
    email = _email()

    def failing_send(*args, **kwargs):
        raise auth_otp.EmailSendError("provider rejected the send")

    monkeypatch.setattr(auth_otp, "send_otp_email", failing_send)
    response = _send(client, email, "login")
    assert response.status_code == 502

    # A code that never reached the user must not stay valid.
    row = fake_store.rows[-1]
    assert row["consumed_at"] is not None


def test_expired_code_is_rejected(auth_env) -> None:
    client, sent, fake_store = auth_env["client"], auth_env["sent"], auth_env["store"]
    email = _email()
    assert _send(client, email, "login").status_code == 200

    fake_store.rows[-1]["expires_at"] = (datetime.now(timezone.utc) - timedelta(seconds=1)).isoformat()
    response = client.post(
        "/api/auth/otp/verify",
        json={"email": email, "purpose": "login", "code": sent["code"]},
        headers=_headers(),
    )
    assert response.status_code == 400


def test_password_reset_completes_through_admin_api(auth_env, monkeypatch) -> None:
    client, sent = auth_env["client"], auth_env["sent"]
    email = _email()
    updates: list[tuple[str, str]] = []
    monkeypatch.setattr(auth_otp.supabase_admin, "get_user_by_email", lambda addr: {"id": "user-1", "email": addr})
    monkeypatch.setattr(
        auth_otp.supabase_admin,
        "update_password",
        lambda user_id, password: updates.append((user_id, password)) or {"id": user_id},
    )

    assert _send(client, email, "reset").status_code == 200
    verified = client.post(
        "/api/auth/otp/verify",
        json={"email": email, "purpose": "reset", "code": sent["code"]},
        headers=_headers(),
    )
    assert verified.status_code == 200

    done = client.post(
        "/api/auth/reset/complete",
        json={"ticket": verified.json()["ticket"], "new_password": "new-pass-123"},
    )
    assert done.status_code == 200
    assert updates == [("user-1", "new-pass-123")]


def test_registration_requires_verified_ticket(auth_env, monkeypatch) -> None:
    client = auth_env["client"]
    created: list[tuple[str, str, str]] = []
    monkeypatch.setattr(
        auth_otp.supabase_admin,
        "create_user",
        lambda email, password, name="": created.append((email, password, name)) or {"id": "new-user"},
    )

    blocked = client.post(
        "/api/auth/register/complete",
        json={"ticket": "not-a-ticket", "password": "strong-pass-1"},
    )
    assert blocked.status_code == 400
    assert created == []

    # A reset ticket must not authorize account creation.
    reset_email = _email()
    monkeypatch.setattr(
        auth_otp.supabase_admin,
        "get_user_by_email",
        lambda addr: {"id": "user-1", "email": addr} if addr == reset_email else None,
    )
    assert _send(client, reset_email, "reset").status_code == 200
    reset_sent = auth_env["sent"]["code"]
    reset_ticket = client.post(
        "/api/auth/otp/verify",
        json={"email": reset_email, "purpose": "reset", "code": reset_sent},
        headers=_headers(),
    ).json()["ticket"]
    wrong_purpose = client.post(
        "/api/auth/register/complete",
        json={"ticket": reset_ticket, "password": "strong-pass-1"},
    )
    assert wrong_purpose.status_code == 400

    register_email = _email()
    assert _send(client, register_email, "register").status_code == 200
    ticket = client.post(
        "/api/auth/otp/verify",
        json={"email": register_email, "purpose": "register", "code": auth_env["sent"]["code"]},
        headers=_headers(),
    ).json()["ticket"]
    done = client.post(
        "/api/auth/register/complete",
        json={"ticket": ticket, "password": "strong-pass-1", "name": "Test"},
    )
    assert done.status_code == 200
    assert created == [(register_email, "strong-pass-1", "Test")]


def test_short_password_is_rejected(auth_env, monkeypatch) -> None:
    client = auth_env["client"]
    monkeypatch.setattr(auth_otp.supabase_admin, "create_user", lambda *a, **k: {"id": "x"})
    email = _email()
    assert _send(client, email, "register").status_code == 200
    ticket = client.post(
        "/api/auth/otp/verify",
        json={"email": email, "purpose": "register", "code": auth_env["sent"]["code"]},
        headers=_headers(),
    ).json()["ticket"]

    response = client.post(
        "/api/auth/register/complete",
        json={"ticket": ticket, "password": "short"},
    )
    assert response.status_code == 400
