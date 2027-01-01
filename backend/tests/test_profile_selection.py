"""Profile ownership listing and saved active-profile selection."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from fastapi.testclient import TestClient

import main as app
from api.routers import profiles as profiles_router
from config import settings
from crypto import sha256_hex


class _FakeStore:
    def __init__(self, rows=None, active=None, profile_rows=None):
        self.rows = rows or []
        self.active = active
        self.profile_rows = profile_rows or {}
        self.saved = []

    def list_profiles_by_owner(self, user_id="", email=""):
        return list(self.rows)

    def get_active_profile(self, user_id):
        return self.active

    def get_profile(self, slug):
        return self.profile_rows.get(slug)

    def set_active_profile(self, user_id, slug):
        self.saved.append((user_id, slug))
        return True

    def update_profile(self, slug, patch):
        row = self.profile_rows.get(slug)
        if row is not None:
            row.update(patch)
            return dict(row)
        for item in self.rows:
            if item.get("slug") == slug:
                item.update(patch)
                return dict(item)
        return None


def _client():
    return TestClient(app.app)


def _row(slug, owner="u1"):
    return {
        "slug": slug,
        "owner_user_id": owner,
        "owner_email": "me@example.com",
        "jira_cloud_url": "https://acme.atlassian.net",
        "jira_email": "jira@example.com",
        "jira_api_token_enc": "",
        "llm_api_key_enc": "",
        "project_keys": "PFIN",
        "llm_provider": "gemini",
        "llm_model": "gemini-flash-latest",
    }


def _auth_as(monkeypatch, user):
    monkeypatch.setattr(profiles_router, "_supabase_user_from_bearer", lambda request: user)


def test_list_my_profiles_returns_saved_active_only_when_still_owned(monkeypatch):
    _auth_as(monkeypatch, {"id": "u1", "email": "me@example.com"})
    fake = _FakeStore(rows=[_row("alpha"), _row("beta")], active="beta")
    monkeypatch.setattr(profiles_router, "store", fake)

    resp = _client().get("/api/profiles/mine/list", headers={"Authorization": "Bearer token"})

    assert resp.status_code == 200
    body = resp.json()
    assert [p["slug"] for p in body["profiles"]] == ["alpha", "beta"]
    assert body["active_profile_slug"] == "beta"

    fake.active = "not-mine"
    resp = _client().get("/api/profiles/mine/list", headers={"Authorization": "Bearer token"})
    assert resp.json()["active_profile_slug"] is None


def test_set_active_profile_requires_ownership(monkeypatch):
    _auth_as(monkeypatch, {"id": "u1", "email": "me@example.com"})
    other = {**_row("other", owner="u2"), "owner_email": "someone-else@example.com"}
    fake = _FakeStore(profile_rows={"alpha": _row("alpha", owner="u1"), "other": other})
    monkeypatch.setattr(profiles_router, "store", fake)

    client = _client()
    ok = client.put(
        "/api/profiles/mine/active",
        json={"slug": "alpha"},
        headers={"Authorization": "Bearer token"},
    )
    assert ok.status_code == 200
    assert ok.json()["persisted"] is True
    assert fake.saved == [("u1", "alpha")]

    denied = client.put(
        "/api/profiles/mine/active",
        json={"slug": "other"},
        headers={"Authorization": "Bearer token"},
    )
    assert denied.status_code == 404
    assert fake.saved == [("u1", "alpha")]


def test_set_active_profile_requires_login(monkeypatch):
    _auth_as(monkeypatch, None)
    monkeypatch.setattr(profiles_router, "store", _FakeStore())
    resp = _client().put("/api/profiles/mine/active", json={"slug": "alpha"})
    assert resp.status_code == 401


def test_list_my_profiles_backfills_owner_id_for_email_only_row(monkeypatch):
    _auth_as(monkeypatch, {"id": "u1", "email": "Me@Example.com"})
    row = {**_row("legacy"), "owner_user_id": None, "owner_email": "me@example.com"}
    fake = _FakeStore(rows=[row])
    monkeypatch.setattr(profiles_router, "store", fake)

    resp = _client().get("/api/profiles/mine/list", headers={"Authorization": "Bearer token"})

    assert resp.status_code == 200
    assert row["owner_user_id"] == "u1"
    assert [p["slug"] for p in resp.json()["profiles"]] == ["legacy"]
    assert resp.json()["user"]["is_demo"] is False


def test_list_my_profiles_marks_demo_account(monkeypatch):
    _auth_as(monkeypatch, {"id": "demo-id", "email": "demo@example.com"})
    monkeypatch.setattr(settings, "demo_user_email", "demo@example.com")
    fake = _FakeStore(rows=[])
    monkeypatch.setattr(profiles_router, "store", fake)

    resp = _client().get("/api/profiles/mine/list", headers={"Authorization": "Bearer token"})

    assert resp.status_code == 200
    assert resp.json()["user"]["is_demo"] is True


def test_claim_unowned_profile_with_valid_token_sets_owner(monkeypatch):
    _auth_as(monkeypatch, {"id": "u1", "email": "me@example.com"})
    token = "valid-profile-token-123456"
    row = {**_row("legacy", owner=None), "owner_user_id": None, "owner_email": None, "access_token_hash": sha256_hex(token)}
    fake = _FakeStore(profile_rows={"legacy": row})
    monkeypatch.setattr(profiles_router, "store", fake)

    resp = _client().post(
        "/api/profiles/legacy/claim",
        headers={"Authorization": "Bearer token", "X-SRR-Token": token},
    )

    assert resp.status_code == 200
    assert row["owner_user_id"] == "u1"
    assert row["owner_email"] == "me@example.com"


def test_claim_unowned_profile_rejects_bad_token(monkeypatch):
    _auth_as(monkeypatch, {"id": "u1", "email": "me@example.com"})
    row = {**_row("legacy", owner=None), "owner_user_id": None, "owner_email": None, "access_token_hash": sha256_hex("real-token-123456789")}
    fake = _FakeStore(profile_rows={"legacy": row})
    monkeypatch.setattr(profiles_router, "store", fake)

    resp = _client().post(
        "/api/profiles/legacy/claim",
        headers={"Authorization": "Bearer token", "X-SRR-Token": "wrong-token-123456789"},
    )

    assert resp.status_code == 401
    assert row["owner_user_id"] is None


def test_claim_refuses_profile_owned_by_another_account(monkeypatch):
    _auth_as(monkeypatch, {"id": "u2", "email": "other@example.com"})
    token = "valid-profile-token-123456"
    row = {**_row("owned", owner="u1"), "owner_email": "me@example.com", "access_token_hash": sha256_hex(token)}
    fake = _FakeStore(profile_rows={"owned": row})
    monkeypatch.setattr(profiles_router, "store", fake)

    resp = _client().post(
        "/api/profiles/owned/claim",
        headers={"Authorization": "Bearer token", "X-SRR-Token": token},
    )

    assert resp.status_code == 409
    assert row["owner_user_id"] == "u1"
    assert row["owner_email"] == "me@example.com"


def test_claim_by_email_owner_backfills_user_id_without_token(monkeypatch):
    _auth_as(monkeypatch, {"id": "u1", "email": "me@example.com"})
    row = {**_row("legacy"), "owner_user_id": None, "owner_email": "me@example.com"}
    fake = _FakeStore(profile_rows={"legacy": row})
    monkeypatch.setattr(profiles_router, "store", fake)

    resp = _client().post("/api/profiles/legacy/claim", headers={"Authorization": "Bearer token"})

    assert resp.status_code == 200
    assert row["owner_user_id"] == "u1"


def test_demo_account_cannot_claim_unowned_profile(monkeypatch):
    _auth_as(monkeypatch, {"id": "demo-id", "email": "demo@example.com"})
    monkeypatch.setattr(settings, "demo_user_email", "demo@example.com")
    token = "valid-profile-token-123456"
    row = {**_row("legacy", owner=None), "owner_user_id": None, "owner_email": None, "access_token_hash": sha256_hex(token)}
    fake = _FakeStore(profile_rows={"legacy": row})
    monkeypatch.setattr(profiles_router, "store", fake)

    resp = _client().post(
        "/api/profiles/legacy/claim",
        headers={"Authorization": "Bearer token", "X-SRR-Token": token},
    )

    assert resp.status_code == 403
    assert row["owner_user_id"] is None
