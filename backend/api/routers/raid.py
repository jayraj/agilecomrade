"""Manual RAID log items (Risks, Assumptions, Issues, Dependencies).

Detected risks live in `snapshot.risks` and their human decisions in
`snapshot.risk_decisions`. Manual readiness/standup items live alongside them
under `snapshot.raid_items` so they survive syncs and sprint rollover without a
separate database migration.
"""

import logging
import re
from datetime import date
from difflib import SequenceMatcher
from io import BytesIO

from fastapi import APIRouter, Request
from fastapi.responses import Response
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from api.deps import _auth, _error
from risk_components import now_utc
from risk_explainer import DECISION_STATUSES, PENDING_STATUS, _normalize_follow_up_date
from services import store
from services.snapshot_service import _get_or_refresh_snapshot

logger = logging.getLogger(__name__)

router = APIRouter()

RAID_TYPES = ("Risk", "Assumption", "Issue", "Dependency")
RAID_PREFIX = {"Risk": "R", "Assumption": "A", "Issue": "I", "Dependency": "D"}
STATUSES = set(DECISION_STATUSES) | {PENDING_STATUS}
SEVERITIES = {"", "LOW", "MEDIUM", "HIGH", "CRITICAL"}
SCRUM_MASTER = "Scrum Master"
_OWNER_PLACEHOLDERS = {"", "unassigned", "none", "n/a", "-", "—"}

# Same mapping as the frontend RAID projection (RiskRegister.tsx).
_ISSUE_TYPES = ("BUG", "OVERDUE", "DUE_DATE", "NOT_STARTED", "STALLED", "BOTTLENECK", "UNASSIGNED")

_XLSX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
_EXPORT_COLUMNS = (
    ("ID", 14),
    ("Sprint", 24),
    ("Type", 14),
    ("Title / Description", 52),
    ("Severity / Score", 18),
    ("Status", 22),
    ("Response", 44),
    ("Owner", 22),
    ("Due", 13),
    ("Sprint / Release", 26),
)
_MAX_EXPORT_ROWS = 5000
_ILLEGAL_XML_CHARS = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")


def _clean_owner(value) -> str:
    if not isinstance(value, str):
        return ""
    v = value.strip()
    return "" if v.lower() in _OWNER_PLACEHOLDERS else v


def _text(value, limit: int = 4000) -> str:
    return str(value or "").strip()[:limit]


def _raid_kind(risk_type: str) -> str:
    t = (risk_type or "").upper()
    if "DEPENDENCY" in t:
        return "Dependency"
    if any(token in t for token in _ISSUE_TYPES):
        return "Issue"
    return "Risk"


def _raid_type(value) -> str:
    raw = _text(value).lower()
    for kind in RAID_TYPES:
        if kind.lower() == raw:
            return kind
    return "Risk"


def _status(value, default: str = "owned") -> str:
    raw = _text(value).lower()
    return raw if raw in STATUSES else default


def _due_date(value) -> str:
    return _normalize_follow_up_date(value)


def _similarity(a: str, b: str) -> float:
    return SequenceMatcher(None, (a or "").lower().strip(), (b or "").lower().strip()).ratio()


def _next_id(items: list[dict], raid_type: str) -> str:
    prefix = RAID_PREFIX[raid_type]
    used = {str(item.get("id") or "") for item in items}
    n = 1
    while f"{prefix}-M{n:03d}" in used:
        n += 1
    return f"{prefix}-M{n:03d}"


def _candidate(
    *,
    item_id: str,
    title: str,
    raid_type: str,
    sprint_key: str,
    status: str,
    source: str,
    risk_id: str = "",
    jira_key: str = "",
    similarity: float = 1.0,
) -> dict:
    return {
        "id": item_id,
        "title": title,
        "raid_type": raid_type,
        "sprint_key": sprint_key,
        "status": status,
        "source": source,
        "risk_id": risk_id,
        "jira_key": jira_key,
        "similarity": round(similarity, 2),
    }


def _detect_duplicates(
    snapshot: dict,
    *,
    raid_type: str,
    title: str,
    sprint_key: str,
    jira_key: str,
    linked_risk_id: str = "",
    exclude_id: str = "",
) -> tuple[dict | None, list[dict]]:
    """Return (exact duplicate, probable candidates) for a manual RAID item.

    Exact = same Jira issue key + same RAID type + same sprint. Only that case
    is safe to auto-link; fuzzy matches are suggestions a human must confirm.
    """
    exact: dict | None = None
    probable: dict[str, dict] = {}
    text = f"{title} {linked_risk_id}".lower()
    sprint = (sprint_key or "").strip()

    def consider(candidate: dict, same_jira: bool, same_sprint: bool, kind_matches: bool, sim: float):
        nonlocal exact
        if same_jira and same_sprint and kind_matches:
            if exact is None:
                exact = candidate
            return
        if kind_matches and same_sprint and (same_jira or sim >= 0.72):
            candidate["similarity"] = round(max(sim, 0.72), 2)
            probable[candidate["id"]] = candidate
        elif same_jira and kind_matches:
            candidate["similarity"] = round(max(sim, 0.6), 2)
            probable[candidate["id"]] = candidate

    for risk in snapshot.get("risks") or []:
        risk_id = str(risk.get("risk_id") or "")
        if not risk_id or risk_id == exclude_id:
            continue
        risk_kind = _raid_kind(str(risk.get("type") or ""))
        risk_sprint = str(risk.get("sprint_key") or "")
        risk_jira = str(risk.get("issue_key") or "")
        same_jira = bool(jira_key and risk_jira and jira_key.lower() == risk_jira.lower())
        mentioned = bool(risk_jira and risk_jira.lower() in text)
        sim = _similarity(title, str(risk.get("summary") or risk_jira or risk.get("type") or ""))
        candidate = _candidate(
            item_id=risk_id,
            title=str(risk.get("summary") or risk_jira or risk.get("type") or risk_id),
            raid_type=risk_kind,
            sprint_key=risk_sprint,
            status=str((risk.get("decision") or {}).get("status") or "pending"),
            source="detected",
            risk_id=risk_id,
            jira_key=risk_jira,
            similarity=1.0 if same_jira else sim,
        )
        consider(candidate, same_jira or mentioned, risk_sprint == sprint, risk_kind == raid_type, sim)

    for item in snapshot.get("raid_items") or []:
        item_id = str(item.get("id") or "")
        if not item_id or item_id == exclude_id:
            continue
        item_kind = _raid_type(item.get("raid_type"))
        item_sprint = str(item.get("sprint_key") or "")
        item_jira = str(item.get("jira_key") or "")
        same_jira = bool(jira_key and item_jira and jira_key.lower() == item_jira.lower())
        same_link = bool(linked_risk_id and str(item.get("linked_risk_id") or "") == linked_risk_id)
        sim = _similarity(title, str(item.get("title") or ""))
        candidate = _candidate(
            item_id=item_id,
            title=str(item.get("title") or item_id),
            raid_type=item_kind,
            sprint_key=item_sprint,
            status=str(item.get("status") or "pending"),
            source="manual",
            risk_id=str(item.get("linked_risk_id") or ""),
            jira_key=item_jira,
            similarity=1.0 if same_jira else sim,
        )
        consider(candidate, same_jira or same_link, item_sprint == sprint, item_kind == raid_type, sim)

    candidates = sorted(probable.values(), key=lambda c: c.get("similarity", 0), reverse=True)[:5]
    return exact, candidates


def _snapshot_with_items(row: dict, snapshot: dict, items: list[dict]) -> dict:
    updated = {**snapshot, "raid_items": items}
    store.update_profile(row["slug"], {"snapshot": updated})
    return updated


@router.get("/api/raid-items")
def list_raid_items(request: Request):
    row, error = _auth(request)
    if error:
        return error
    snapshot, _ = _get_or_refresh_snapshot(row, allow_stale=True)
    return {"status": "ok", "items": snapshot.get("raid_items") or []}


@router.post("/api/raid-items")
def create_raid_item(request: Request, body: dict = None):
    row, error = _auth(request)
    if error:
        return error

    body = body or {}
    title = _text(body.get("title"))
    if not title:
        return _error("title is required", 400)
    raid_type = _raid_type(body.get("raid_type"))
    sprint_key = _text(body.get("sprint_key"), 300)
    jira_key = _text(body.get("jira_key"), 80)
    linked_risk_id = _text(body.get("linked_risk_id"), 200)
    allow_duplicate = bool(body.get("allow_duplicate"))

    snapshot, _ = _get_or_refresh_snapshot(row, allow_stale=True)
    items = list(snapshot.get("raid_items") or [])
    exact, candidates = _detect_duplicates(
        snapshot,
        raid_type=raid_type,
        title=title,
        sprint_key=sprint_key,
        jira_key=jira_key,
        linked_risk_id=linked_risk_id,
    )
    if linked_risk_id:
        # The user already chose the item to link; don't suggest it as a duplicate.
        candidates = [
            c for c in candidates if c.get("risk_id") != linked_risk_id and c.get("id") != linked_risk_id
        ]
    if exact and not linked_risk_id:
        return {
            "status": "linked",
            "message": "This matches an existing RAID item, so it was linked instead of duplicated.",
            "duplicate_of": exact,
            "candidates": candidates,
        }
    if candidates and not allow_duplicate:
        return {
            "status": "possible_duplicate",
            "message": "Possible duplicates found. Link an existing item or create this one anyway.",
            "candidates": candidates,
        }

    now = now_utc().isoformat()
    item = {
        "id": _next_id(items, raid_type),
        "raid_type": raid_type,
        "title": title,
        "description": _text(body.get("description")),
        "sprint_key": sprint_key,
        "severity": _text(body.get("severity")).upper() if _text(body.get("severity")).upper() in SEVERITIES else "",
        "status": _status(body.get("status")),
        "response": _text(body.get("response")),
        "owner": _clean_owner(body.get("owner")) or SCRUM_MASTER,
        "due_date": _due_date(body.get("due_date")),
        "jira_key": jira_key,
        "linked_risk_id": linked_risk_id,
        "source": "linked" if linked_risk_id else "manual",
        "created_at": now,
        "updated_at": now,
    }
    if item["status"] == "resolved":
        item["resolved_at"] = now
    items.append(item)
    _snapshot_with_items(row, snapshot, items)
    logger.info("🧾 Manual RAID item added | id=%s type=%s profile=%s", item["id"], raid_type, row["slug"])
    return {"status": "created", "item": item, "candidates": candidates}


@router.post("/api/raid-export")
def export_raid_items(request: Request, body: dict = None):
    """Build an Excel (.xlsx) workbook from the RAID rows the user is viewing.

    The frontend sends the canonical row projection (IDs, sprint names, owner
    fallbacks) so the download matches exactly what is on screen, including the
    active status/search filter.
    """
    row, error = _auth(request)
    if error:
        return error

    body = body or {}
    rows = body.get("rows")
    if not isinstance(rows, list):
        return _error("rows must be a list", 400)
    if len(rows) > _MAX_EXPORT_ROWS:
        return _error(f"Too many rows to export (max {_MAX_EXPORT_ROWS})", 400)
    rows = [item for item in rows if isinstance(item, dict)]

    content = _build_raid_workbook(rows)
    filename = f"raid-log-{now_utc().strftime('%Y-%m-%d')}.xlsx"
    logger.info("📊 RAID log exported | rows=%s profile=%s", len(rows), row.get("slug"))
    return Response(
        content=content,
        media_type=_XLSX_MEDIA_TYPE,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


def _cell_text(value) -> str:
    """Normalise a value for an Excel string cell (safe, no control chars)."""
    text = "" if value is None else str(value)
    text = _ILLEGAL_XML_CHARS.sub("", text)
    # Excel's hard cell limit; keep headroom for formatting/newlines.
    return text[:32000]


def _set_text(cell, value) -> None:
    cell.value = _cell_text(value)
    # Force a literal string cell: openpyxl otherwise treats leading "=" as a
    # formula, which would let exported Jira/manual text execute in Excel.
    cell.data_type = "s"


def _parse_due_date(value):
    raw = _cell_text(value).strip()[:10]
    if not raw:
        return None
    try:
        return date.fromisoformat(raw)
    except ValueError:
        return None


def _build_raid_workbook(rows: list[dict]) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "RAID Log"

    header_fill = PatternFill("solid", fgColor="1E293B")
    header_font = Font(bold=True, color="FFFFFF", size=11)
    header_alignment = Alignment(horizontal="left", vertical="center")
    thin = Side(style="thin", color="E4E4E7")
    border = Border(left=thin, right=thin, top=thin, bottom=thin)
    alt_fill = PatternFill("solid", fgColor="F8FAFC")
    wrap = Alignment(vertical="top", wrap_text=True)
    center = Alignment(vertical="top", horizontal="center")

    for column, (title, width) in enumerate(_EXPORT_COLUMNS, start=1):
        cell = ws.cell(row=1, column=column)
        _set_text(cell, title)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = header_alignment
        cell.border = border
        ws.column_dimensions[get_column_letter(column)].width = width
    ws.row_dimensions[1].height = 22
    ws.freeze_panes = "A2"

    for offset, row in enumerate(rows):
        excel_row = offset + 2
        severity = _cell_text(row.get("severity")).strip().upper()
        score = row.get("score")
        severity_score = f"{severity} ({score})" if severity and score is not None else severity
        values = (
            row.get("raidId") or row.get("id"),
            row.get("sprintName") or row.get("sprint"),
            row.get("raid") or row.get("raidType") or row.get("type"),
            row.get("titleText") or row.get("title"),
            severity_score,
            row.get("statusText") or row.get("status"),
            row.get("responseText") or row.get("response"),
            row.get("owner"),
            row.get("dueDate") if row.get("dueDate") is not None else row.get("due"),
            row.get("sprintRelease") or row.get("sprintName") or row.get("sprint"),
        )
        for column, value in enumerate(values, start=1):
            cell = ws.cell(row=excel_row, column=column)
            if column == 9:
                due = _parse_due_date(value)
                if due is not None:
                    cell.value = due
                    cell.number_format = "yyyy-mm-dd"
                    cell.alignment = center
                else:
                    _set_text(cell, value)
                    cell.alignment = center
            else:
                _set_text(cell, value)
                cell.alignment = wrap
            cell.border = border
            if offset % 2 == 1:
                cell.fill = alt_fill
        ws.row_dimensions[excel_row].height = 32

    last_column = get_column_letter(len(_EXPORT_COLUMNS))
    ws.auto_filter.ref = f"A1:{last_column}{max(1, len(rows) + 1)}"

    buffer = BytesIO()
    wb.save(buffer)
    return buffer.getvalue()


@router.patch("/api/raid-items/{item_id}")
def update_raid_item(item_id: str, request: Request, body: dict = None):
    row, error = _auth(request)
    if error:
        return error

    snapshot, _ = _get_or_refresh_snapshot(row, allow_stale=True)
    items = list(snapshot.get("raid_items") or [])
    index = next((i for i, item in enumerate(items) if str(item.get("id")) == item_id), None)
    if index is None:
        return _error("RAID item not found", 404)

    body = body or {}
    item = dict(items[index])
    if "title" in body:
        title = _text(body.get("title"))
        if not title:
            return _error("title cannot be empty", 400)
        item["title"] = title
    if "raid_type" in body:
        item["raid_type"] = _raid_type(body.get("raid_type"))
    if "description" in body:
        item["description"] = _text(body.get("description"))
    if "sprint_key" in body:
        item["sprint_key"] = _text(body.get("sprint_key"), 300)
    if "severity" in body:
        severity = _text(body.get("severity")).upper()
        item["severity"] = severity if severity in SEVERITIES else ""
    if "status" in body:
        item["status"] = _status(body.get("status"), item.get("status") or "owned")
        if item["status"] == "resolved":
            item.setdefault("resolved_at", now_utc().isoformat())
        else:
            item.pop("resolved_at", None)
    if "response" in body:
        item["response"] = _text(body.get("response"))
    if "owner" in body:
        item["owner"] = _clean_owner(body.get("owner")) or SCRUM_MASTER
    if "due_date" in body:
        item["due_date"] = _due_date(body.get("due_date"))
    if "jira_key" in body:
        item["jira_key"] = _text(body.get("jira_key"), 80)
    if "linked_risk_id" in body:
        item["linked_risk_id"] = _text(body.get("linked_risk_id"), 200)
        item["source"] = "linked" if item["linked_risk_id"] else "manual"

    # Re-run duplicate checks only when identifying fields change, so a routine
    # status/owner/due update from the RAID log never asks for confirmation.
    identity_keys = ("title", "raid_type", "sprint_key", "jira_key", "linked_risk_id")
    if any(key in body for key in identity_keys):
        linked = str(item.get("linked_risk_id") or "")
        _, candidates = _detect_duplicates(
            snapshot,
            raid_type=_raid_type(item.get("raid_type")),
            title=str(item.get("title") or ""),
            sprint_key=str(item.get("sprint_key") or ""),
            jira_key=str(item.get("jira_key") or ""),
            linked_risk_id=linked,
            exclude_id=item_id,
        )
        if linked:
            candidates = [c for c in candidates if c.get("risk_id") != linked and c.get("id") != linked]
        if candidates and not body.get("allow_duplicate"):
            return {
                "status": "possible_duplicate",
                "message": "Possible duplicates found. Link an existing item or save this one anyway.",
                "candidates": candidates,
            }

    item["updated_at"] = now_utc().isoformat()
    items[index] = item
    _snapshot_with_items(row, snapshot, items)
    return {"status": "updated", "item": item}


@router.delete("/api/raid-items/{item_id}")
def delete_raid_item(item_id: str, request: Request):
    row, error = _auth(request)
    if error:
        return error

    snapshot, _ = _get_or_refresh_snapshot(row, allow_stale=True)
    items = list(snapshot.get("raid_items") or [])
    remaining = [item for item in items if str(item.get("id")) != item_id]
    if len(remaining) == len(items):
        return _error("RAID item not found", 404)
    _snapshot_with_items(row, snapshot, remaining)
    return {"status": "deleted", "id": item_id}
