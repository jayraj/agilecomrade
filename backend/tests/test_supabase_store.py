import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from supabase_store import SupabaseStore


class _Resp:
    def __init__(self, status_code: int = 200, text: str = "[]"):
        self.status_code = status_code
        self.text = text

    def json(self):
        return json.loads(self.text)


def _store() -> SupabaseStore:
    return SupabaseStore(url="https://example.supabase.co", service_role_key="service-role-key")


def _capture(monkeypatch, status_code: int = 200, text: str = "[]"):
    """Record the (method, url, kwargs) of the single request the store makes."""
    seen = {}

    def fake_request(method, url, **kwargs):
        seen["method"] = method
        seen["url"] = url
        seen["kwargs"] = kwargs
        return _Resp(status_code, text)

    monkeypatch.setattr("supabase_store.requests.request", fake_request)
    return seen


def test_delete_omits_content_type(monkeypatch) -> None:
    """A bodyless DELETE must not advertise a JSON payload (PostgREST PGRST123)."""
    seen = _capture(monkeypatch, text='[{"slug": "acme"}]')
    _store().delete_profile("acme")
    assert seen["method"] == "DELETE"
    assert seen["url"].endswith("/rest/v1/profiles?slug=eq.acme")
    assert "Content-Type" not in seen["kwargs"]["headers"]


def test_delete_returns_the_removed_rows(monkeypatch) -> None:
    _capture(monkeypatch, text='[{"slug": "acme"}]')
    assert _store().delete_profile("acme") == [{"slug": "acme"}]


def test_delete_on_missing_row_returns_empty(monkeypatch) -> None:
    """Zero echoed rows means nothing matched — callers turn this into a 404."""
    _capture(monkeypatch, text="[]")
    assert _store().delete_profile("gone") == []


def test_payload_calls_keep_content_type(monkeypatch) -> None:
    seen = _capture(monkeypatch, text='[{"slug": "acme"}]')
    _store().create_profile({"slug": "acme"})
    assert seen["method"] == "POST"
    assert seen["kwargs"]["headers"]["Content-Type"] == "application/json"
    assert seen["kwargs"]["json"] == {"slug": "acme"}


def test_http_error_raises(monkeypatch) -> None:
    _capture(monkeypatch, status_code=400, text="{}")
    try:
        _store().delete_profile("acme")
    except RuntimeError as exc:
        assert "HTTP 400" in str(exc)
    else:
        raise AssertionError("expected RuntimeError for a non-2xx response")


def _sequence(monkeypatch, handler):
    """Route fake requests by method/url; record every call in `seen`."""
    seen = []

    def fake_request(method, url, **kwargs):
        seen.append({"method": method, "url": url, "kwargs": kwargs})
        return handler(method, url, kwargs)

    monkeypatch.setattr("supabase_store.requests.request", fake_request)
    return seen


def test_list_profiles_by_owner_orders_merges_and_dedupes(monkeypatch) -> None:
    def handler(method, url, kwargs):
        if "owner_user_id=eq.u1" in url:
            return _Resp(text=json.dumps([
                {"slug": "beta", "updated_at": "2026-01-03T00:00:00Z"},
                {"slug": "alpha", "updated_at": "2026-01-01T00:00:00Z"},
            ]))
        if "owner_email=eq.me%40example.com" in url:
            return _Resp(text=json.dumps([
                {"slug": "gamma", "updated_at": "2026-01-02T00:00:00Z"},
                {"slug": "alpha", "updated_at": "2026-01-01T00:00:00Z"},
            ]))
        raise AssertionError(f"unexpected URL {url}")

    seen = _sequence(monkeypatch, handler)
    rows = _store().list_profiles_by_owner("u1", "me@example.com")

    assert [r["slug"] for r in rows] == ["beta", "gamma", "alpha"]
    assert len(seen) == 2
    assert all("order=updated_at.desc,created_at.desc,slug.asc" in call["url"] for call in seen)


def test_list_profiles_by_owner_falls_back_to_email_when_id_has_no_rows(monkeypatch) -> None:
    def handler(method, url, kwargs):
        if "owner_user_id=" in url:
            return _Resp(text="[]")
        if "owner_email=" in url:
            return _Resp(text=json.dumps([{"slug": "legacy", "created_at": "2026-01-01T00:00:00Z"}]))
        raise AssertionError(f"unexpected URL {url}")

    seen = _sequence(monkeypatch, handler)
    rows = _store().list_profiles_by_owner("google-id", "me@example.com")

    assert [r["slug"] for r in rows] == ["legacy"]
    assert any("owner_email=" in call["url"] for call in seen)


def test_active_profile_preference_roundtrip(monkeypatch) -> None:
    def handler(method, url, kwargs):
        if method == "GET":
            return _Resp(text=json.dumps([{"active_profile_slug": "acme"}]))
        return _Resp(text=json.dumps([{"user_id": "u1", "active_profile_slug": "acme"}]))

    seen = _sequence(monkeypatch, handler)
    store = _store()

    assert store.get_active_profile("u1") == "acme"
    assert store.set_active_profile("u1", "acme") is True

    post = [call for call in seen if call["method"] == "POST"][0]
    assert "user_preferences?on_conflict=user_id" in post["url"]
    assert post["kwargs"]["json"]["user_id"] == "u1"
    assert post["kwargs"]["json"]["active_profile_slug"] == "acme"
    assert "resolution=merge-duplicates" in post["kwargs"]["headers"]["Prefer"]


def test_active_profile_preference_fails_soft(monkeypatch) -> None:
    _capture(monkeypatch, status_code=500, text="{}")
    store = _store()
    assert store.get_active_profile("u1") is None
    assert store.set_active_profile("u1", "acme") is False


def test_active_profile_preference_falls_back_to_kv_store(monkeypatch) -> None:
    calls = []

    def handler(method, url, kwargs):
        calls.append((method, url, kwargs))
        if url.split("/rest/v1/")[-1].startswith("user_preferences"):
            return _Resp(status_code=500, text="{}")
        if method == "GET":
            return _Resp(text=json.dumps([{"value": {"active_profile_slug": "acme"}}]))
        return _Resp(text=json.dumps([{"bucket": "user_preferences", "key": "u1"}]))

    _sequence(monkeypatch, handler)
    store = _store()

    assert store.get_active_profile("u1") == "acme"
    assert store.set_active_profile("u1", "acme") is True
    assert any("kv_store" in url for _, url, _ in calls)
