"""Tests for the env-gated demo login endpoint (OTP bypass for demo user only)."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import pytest
from fastapi.testclient import TestClient

import main as app
from api.routers import auth_demo
from config import settings
from state import reset_backend


@pytest.fixture()
def demo_env(monkeypatch):
    reset_backend()
    monkeypatch.setattr(settings, "demo_login_enabled", True)
    monkeypatch.setattr(settings, "demo_user_email", "demo@example.com")
    monkeypatch.setattr(settings, "demo_user_password", "demo-pass")
    monkeypatch.setattr(settings, "supabase_url", "https://example.supabase.co")
    monkeypatch.setattr(settings, "supabase_service_role_key", "svc")
    return TestClient(app.app)


def _post(client: TestClient):
    # unique IP per call to avoid rate-limit bleed across tests
    return client.post("/api/auth/demo-login", json={}, headers={"x-forwarded-for": "203.0.113.77"})


def test_demo_login_disabled_returns_404(monkeypatch):
    reset_backend()
    monkeypatch.setattr(settings, "demo_login_enabled", False)
    client = TestClient(app.app)
    resp = client.post("/api/auth/demo-login", json={})
    assert resp.status_code == 404


def test_demo_login_success_returns_session(demo_env, monkeypatch):
    class FakeResp:
        status_code = 200
        text = "{}"
        def json(self):
            return {
                "access_token": "at",
                "refresh_token": "rt",
                "expires_at": 123,
                "user": {"id": "u1", "email": "demo@example.com"},
            }

    monkeypatch.setattr(auth_demo.requests, "post", lambda *a, **k: FakeResp())
    resp = _post(demo_env)
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert body["session"]["access_token"] == "at"
    assert body["session"]["user"]["email"] == "demo@example.com"


def test_demo_login_bad_credentials_generic_error(demo_env, monkeypatch):
    class FakeResp:
        status_code = 400
        text = "bad"
        def json(self):
            return {"error": "invalid_grant"}

    monkeypatch.setattr(auth_demo.requests, "post", lambda *a, **k: FakeResp())
    resp = _post(demo_env)
    assert resp.status_code == 401
    assert resp.json()["error"] == "Demo login is unavailable right now."


def test_demo_login_rejects_unexpected_user(demo_env, monkeypatch):
    class FakeResp:
        status_code = 200
        text = "{}"
        def json(self):
            return {
                "access_token": "at",
                "refresh_token": "rt",
                "expires_at": 123,
                "user": {"id": "u2", "email": "someone-else@example.com"},
            }

    monkeypatch.setattr(auth_demo.requests, "post", lambda *a, **k: FakeResp())
    resp = _post(demo_env)
    assert resp.status_code == 401
