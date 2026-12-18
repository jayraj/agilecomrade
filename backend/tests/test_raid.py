import os
import sys
from io import BytesIO

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import pytest
from openpyxl import load_workbook

from api.routers import raid


@pytest.fixture()
def raid_env(monkeypatch):
    state = {
        "snapshot": {
            "risks": [
                {
                    "risk_id": "risk-ap-1",
                    "type": "DEPENDENCY",
                    "sprint_key": "AP Sprint 1",
                    "issue_key": "AP-123",
                    "summary": "API access approval pending",
                    "assignee": "Priya",
                    "decision": {},
                }
            ],
            "risk_decisions": {},
            "raid_items": [],
        }
    }
    row = {"slug": "acme"}

    class FakeStore:
        @staticmethod
        def update_profile(slug, patch):
            assert slug == "acme"
            state["snapshot"] = patch["snapshot"]
            return row

    monkeypatch.setattr(raid, "_auth", lambda request: (row, None))
    monkeypatch.setattr(
        raid,
        "_get_or_refresh_snapshot",
        lambda row, allow_stale=True: (state["snapshot"], None),
    )
    monkeypatch.setattr(raid, "store", FakeStore())
    return state


def test_create_manual_item_defaults_owner_and_persists(raid_env):
    response = raid.create_raid_item(
        object(),
        {
            "raid_type": "Risk",
            "title": "Vendor API key not requested",
            "sprint_key": "AP Sprint 1",
            "severity": "high",
            "status": "owned",
            "owner": "  ",
            "due_date": "2026-12-20",
        },
    )
    assert response["status"] == "created"
    item = response["item"]
    assert item["id"] == "R-M001"
    assert item["owner"] == "Scrum Master"
    assert item["severity"] == "HIGH"
    assert item["source"] == "manual"
    assert item["due_date"] == "2026-12-20"
    assert raid_env["snapshot"]["raid_items"] == [item]


def test_exact_issue_key_match_links_without_duplicate(raid_env):
    response = raid.create_raid_item(
        object(),
        {
            "raid_type": "Dependency",
            "title": "API access approval pending",
            "sprint_key": "AP Sprint 1",
            "jira_key": "AP-123",
            "status": "owned",
        },
    )
    assert response["status"] == "linked"
    assert response["duplicate_of"]["id"] == "risk-ap-1"
    assert response["duplicate_of"]["source"] == "detected"
    assert raid_env["snapshot"]["raid_items"] == []


def test_probable_duplicate_requires_confirmation_then_creates_separate(raid_env):
    payload = {
        "raid_type": "Dependency",
        "title": "API access approval pending",
        "sprint_key": "AP Sprint 1",
        "status": "owned",
    }
    first = raid.create_raid_item(object(), payload)
    assert first["status"] == "possible_duplicate"
    assert first["candidates"][0]["id"] == "risk-ap-1"
    assert raid_env["snapshot"]["raid_items"] == []

    created = raid.create_raid_item(object(), {**payload, "allow_duplicate": True})
    assert created["status"] == "created"
    assert created["item"]["id"] == "D-M001"
    assert len(raid_env["snapshot"]["raid_items"]) == 1


def test_link_target_is_not_suggested_as_duplicate(raid_env):
    response = raid.create_raid_item(
        object(),
        {
            "raid_type": "Dependency",
            "title": "API access approval pending",
            "sprint_key": "AP Sprint 1",
            "linked_risk_id": "risk-ap-1",
            "status": "owned",
        },
    )
    assert response["status"] == "created"
    item = response["item"]
    assert item["source"] == "linked"
    assert item["linked_risk_id"] == "risk-ap-1"
    assert response["candidates"] == []


def test_update_status_does_not_trigger_duplicate_prompt(raid_env):
    raid.create_raid_item(
        object(),
        {
            "raid_type": "Dependency",
            "title": "Vendor onboarding unclear",
            "sprint_key": "AP Sprint 1",
            "status": "owned",
        },
    )
    raid.create_raid_item(
        object(),
        {
            "raid_type": "Dependency",
            "title": "API access approval pending",
            "sprint_key": "AP Sprint 1",
            "status": "owned",
            "allow_duplicate": True,
        },
    )
    updated = raid.update_raid_item(
        "D-M002",
        object(),
        {"status": "resolved", "owner": "Sam", "due_date": "2026-12-22"},
    )
    assert updated["status"] == "updated"
    item = updated["item"]
    assert item["status"] == "resolved"
    assert item["owner"] == "Sam"
    assert item["resolved_at"]
    assert raid_env["snapshot"]["raid_items"][1]["status"] == "resolved"


def test_update_title_to_duplicate_requires_confirmation(raid_env):
    raid.create_raid_item(
        object(),
        {
            "raid_type": "Dependency",
            "title": "Vendor onboarding unclear",
            "sprint_key": "AP Sprint 1",
            "status": "owned",
        },
    )
    raid.create_raid_item(
        object(),
        {
            "raid_type": "Dependency",
            "title": "Third party sandbox unavailable",
            "sprint_key": "AP Sprint 1",
            "status": "owned",
            "allow_duplicate": True,
        },
    )
    duplicate = raid.update_raid_item(
        "D-M002",
        object(),
        {"title": "Vendor onboarding unclear"},
    )
    assert duplicate["status"] == "possible_duplicate"
    assert duplicate["candidates"][0]["id"] == "D-M001"
    assert raid_env["snapshot"]["raid_items"][1]["title"] == "Third party sandbox unavailable"

    saved = raid.update_raid_item(
        "D-M002",
        object(),
        {"title": "Vendor onboarding unclear", "allow_duplicate": True},
    )
    assert saved["status"] == "updated"
    assert saved["item"]["title"] == "Vendor onboarding unclear"


def test_delete_and_missing_item(raid_env):
    created = raid.create_raid_item(
        object(),
        {"raid_type": "Risk", "title": "Vendor API key not requested", "status": "owned"},
    )
    item_id = created["item"]["id"]
    deleted = raid.delete_raid_item(item_id, object())
    assert deleted == {"status": "deleted", "id": item_id}
    assert raid_env["snapshot"]["raid_items"] == []

    missing = raid.update_raid_item("R-M999", object(), {"status": "mitigated"})
    assert missing.status_code == 404


def test_export_builds_xlsx_workbook_with_safe_cells(raid_env):
    response = raid.export_raid_items(
        object(),
        {
            "rows": [
                {
                    "raidId": "R-001",
                    "sprintName": "AP Sprint 1",
                    "raid": "Risk",
                    "titleText": '=HYPERLINK("http://evil.example")',
                    "severity": "CRITICAL",
                    "score": 88,
                    "statusText": "Resolved (Still detected)",
                    "responseText": "Mitigate\nNote: owner confirmed",
                    "owner": "Priya",
                    "dueDate": "2026-12-20",
                    "sprintRelease": "AP Sprint 1",
                },
                {
                    "raidId": "R-M001",
                    "sprintName": "",
                    "raid": "Assumption",
                    "titleText": "Vendor API key not requested",
                    "severity": "",
                    "score": None,
                    "statusText": "Owned",
                    "responseText": "",
                    "owner": "Scrum Master",
                    "dueDate": "",
                    "sprintRelease": "",
                },
            ]
        },
    )
    assert response.status_code == 200
    assert response.media_type == raid._XLSX_MEDIA_TYPE
    assert "raid-log-" in response.headers["content-disposition"]

    wb = load_workbook(BytesIO(response.body))
    ws = wb["RAID Log"]
    assert [cell.value for cell in ws[1]] == [
        "ID",
        "Sprint",
        "Type",
        "Title / Description",
        "Severity / Score",
        "Status",
        "Response",
        "Owner",
        "Due",
        "Sprint / Release",
    ]
    assert ws["A2"].value == "R-001"
    assert ws["B2"].value == "AP Sprint 1"
    assert ws["C2"].value == "Risk"
    # A leading "=" must stay a literal string, never an executable formula.
    assert ws["D2"].value.startswith("=HYPERLINK")
    assert ws["D2"].data_type == "s"
    assert ws["E2"].value == "CRITICAL (88)"
    assert ws["F2"].value == "Resolved (Still detected)"
    assert ws["G2"].value == "Mitigate\nNote: owner confirmed"
    assert ws["H2"].value == "Priya"
    assert ws["I2"].is_date
    assert ws["I2"].value.strftime("%Y-%m-%d") == "2026-12-20"
    assert ws["A3"].value == "R-M001"
    assert ws["E3"].value in (None, "")
    assert ws["I3"].value in (None, "")
    assert ws.auto_filter.ref == "A1:J3"
    assert ws.freeze_panes == "A2"


def test_export_validates_row_payload(raid_env):
    not_a_list = raid.export_raid_items(object(), {"rows": "nope"})
    assert not_a_list.status_code == 400

    too_many = raid.export_raid_items(
        object(),
        {"rows": [{"raidId": "R-001"}] * (raid._MAX_EXPORT_ROWS + 1)},
    )
    assert too_many.status_code == 400
