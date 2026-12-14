"""Tests for the AI DSM brief endpoint: parsing, normalisation, and fallback."""

import json
import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import mitigation_agent
from api.routers import report

SNAPSHOT = {
    "last_sync": "2026-12-13T08:00:00Z",
    "risks": [
        {
            "risk_id": "r1",
            "issue_key": "AGE-12",
            "assignee": "Priya",
            "severity": "HIGH",
            "type": "STORY_STALLED",
            "risk_score": 82,
            "summary": "No status change for 5 days",
        }
    ],
    "mitigation_actions": [],
    "risk_register": [],
    "changes_since_last_sync": {"new_count": 1, "resolved_count": 0},
    "predictability": [],
    "flow_metrics": [],
}

AI_PAYLOAD = {
    "overall_health": "Sprint 14 is at risk: one stalled ticket and thin QA coverage.",
    "risks": [
        "AGE-12 has not moved in five days.",
        "QA queue is growing faster than it clears.",
        "AGE-12 has not moved in five days.",
    ],
    "priority_actions": [
        {
            "priority": "now",
            "ticket_key": "AGE-12",
            "owner": "dev-01",
            "action": "Agree a specific unblock step and check-in time.",
            "evidence": "No status change for 5 days",
        },
        {
            "priority": "now",
            "ticket_key": "GHOST-404",
            "owner": "dev-01",
            "action": "Work on an invented issue.",
            "evidence": "No status change for 5 days",
        },
    ],
    "meeting_questions": [
        "What is the next concrete step on AGE-12?",
        "Who owns the QA backlog today?",
    ],
    "developer_questions": [
        {
            "developer": "dev-01",
            "ticket_key": "AGE-12",
            "questions": ["What is blocking AGE-12?", "What help do you need today?"],
        },
        {
            "developer": "dev-01",
            "ticket_key": "AGE-12",
            "questions": ["What is blocking AGE-12?", "Can it land by Thursday?"],
        },
    ],
    "closing": "Leave the meeting with one owner and one next step per risk.",
}


class _Response:
    def __init__(self, text: str) -> None:
        self.text = text


def _patch_agent(monkeypatch, handler):
    real_fallback_reason = mitigation_agent.MitigationAgent._fallback_reason

    class StubAgent:
        def __init__(self, config):
            self.config = config

        def _generate_with_model(self, prompt):
            return handler(prompt)

        @staticmethod
        def _fallback_reason(exc):
            return real_fallback_reason(exc)

    monkeypatch.setattr(mitigation_agent, "MitigationAgent", StubAgent)


@pytest.fixture
def patched_report(monkeypatch):
    monkeypatch.setattr(report, "_auth", lambda request: ({"slug": "team-a"}, None))
    monkeypatch.setattr(report, "_get_or_refresh_snapshot", lambda row, allow_stale=False: (SNAPSHOT, {}))
    return report


def test_ai_brief_returns_four_sections(patched_report, monkeypatch):
    prompts = []

    def respond(prompt):
        prompts.append(prompt)
        return _Response(f"```json\n{json.dumps(AI_PAYLOAD)}\n```")

    _patch_agent(monkeypatch, respond)

    result = patched_report.dsm_report_ai(None)

    assert result["status"] == "ok"
    assert result["source"] == "ai"
    assert result["fallback_reason"] is None
    assert result["overall_health"] == AI_PAYLOAD["overall_health"]
    # Duplicate one-liners are dropped, order preserved.
    assert result["risks"] == AI_PAYLOAD["risks"][:2]
    assert result["meeting_questions"] == AI_PAYLOAD["meeting_questions"]
    assert result["closing"] == AI_PAYLOAD["closing"]
    assert len(result["priority_actions"]) == 1
    assert result["priority_actions"][0] == {
        "priority": "now",
        "ticket_key": "AGE-12",
        "owner": "Priya",
        "action": "Agree a specific unblock step and check-in time.",
        "evidence": "No status change for 5 days",
    }
    assert "Priya" not in prompts[0]

    # Groups for the same developer + ticket merge without repeating questions.
    assert len(result["developer_questions"]) == 1
    group = result["developer_questions"][0]
    assert group["developer"] == "Priya"
    assert group["ticket_key"] == "AGE-12"
    assert group["questions"] == [
        "What is blocking AGE-12?",
        "What help do you need today?",
        "Can it land by Thursday?",
    ]


def test_ai_brief_keeps_legacy_fields_in_sync(patched_report, monkeypatch):
    _patch_agent(monkeypatch, lambda prompt: _Response(json.dumps(AI_PAYLOAD)))

    result = patched_report.dsm_report_ai(None)

    assert result["overall_brief"][0] == AI_PAYLOAD["overall_health"]
    assert result["overall_brief"][1:] == AI_PAYLOAD["risks"][:2]
    assert result["questions"]
    assert {q["question"] for q in result["questions"]} == {
        "What is blocking AGE-12?",
        "What help do you need today?",
        "Can it land by Thursday?",
    }
    assert {q["ticket_key"] for q in result["questions"]} == {"AGE-12"}
    assert {q["owner"] for q in result["questions"]} == {"Priya"}


def test_malformed_json_falls_back_to_rule_based(patched_report, monkeypatch):
    _patch_agent(monkeypatch, lambda prompt: _Response("Sorry, I cannot help with that."))

    result = patched_report.dsm_report_ai(None)

    assert result["status"] == "fallback"
    assert result["source"] == "rule_based"
    assert result["fallback_reason"] == "invalid_response"
    assert result["overall_health"]
    assert result["risks"]
    assert result["meeting_questions"]
    assert result["developer_questions"][0]["developer"] == "Priya"


def test_provider_error_reports_fallback_reason(patched_report, monkeypatch):
    def boom(prompt):
        raise RuntimeError("No LLM provider configured")

    _patch_agent(monkeypatch, boom)

    result = patched_report.dsm_report_ai(None)

    assert result["status"] == "fallback"
    assert result["source"] == "rule_based"
    assert result["fallback_reason"] == "not_configured"
    # Rule-based content is still present so the UI has something to show.
    assert result["overall_health"]
    assert result["meeting_questions"]


def test_empty_sections_fall_back(patched_report, monkeypatch):
    _patch_agent(monkeypatch, lambda prompt: _Response(json.dumps({"closing": "Bye"})))

    result = patched_report.dsm_report_ai(None)

    assert result["status"] == "fallback"
    assert result["fallback_reason"] == "invalid_response"


def test_json_parser_handles_fences_and_braces_inside_strings():
    assert report._parse_ai_object('Intro\n```json\n{"note":"keep {this} brace"}\n```\n') == {
        "note": "keep {this} brace"
    }


def test_priority_actions_require_known_evidence_and_ticket():
    result = report._clean_priority_actions(
        [
            {"ticket_key": "AGE-12", "owner": "dev-01", "action": "Do the work", "evidence": "Known signal"},
            {"ticket_key": "AGE-12", "owner": "dev-01", "action": "Guess the work", "evidence": "Invented signal"},
            {"ticket_key": "GHOST-1", "owner": "dev-01", "action": "Do the work", "evidence": "Known signal"},
        ],
        {"AGE-12"},
        {"dev-01"},
        {"Known signal"},
    )
    assert result == [
        {
            "priority": "today",
            "ticket_key": "AGE-12",
            "owner": "dev-01",
            "action": "Do the work",
            "evidence": "Known signal",
        }
    ]


def test_clean_lines_normalises_and_limits():
    assert report._clean_lines(["  a  b  ", "", None, "a b", {"text": "c"}], 2) == ["a b", "c"]
    assert report._clean_lines("not a list", 3) == []


def test_clean_developer_questions_skips_empty_groups():
    groups = report._clean_developer_questions(
        [
            {"developer": "", "questions": []},
            {"developer": "Sam", "questions": ["  Why blocked?  "]},
            "not a dict",
            {"developer": "Sam", "questions": ["Why blocked?", "ETA?"]},
        ]
    )
    assert groups == [
        {"developer": "Sam", "ticket_key": None, "questions": ["Why blocked?", "ETA?"]}
    ]
