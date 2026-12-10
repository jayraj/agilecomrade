"""DSM brief report (profile-scoped)."""

from fastapi import APIRouter, Request
from fastapi.responses import HTMLResponse

from api.deps import _auth
from services.snapshot_service import _get_or_refresh_snapshot

router = APIRouter()


def _question_for_risk(r: dict) -> str:
    t = (r.get("type") or "").upper()
    key = r.get("issue_key") or "this item"
    if t in ("BLOCKED_DEPENDENCY", "EXTERNAL_DEPENDENCY"):
        return f"What is blocking {key}, who owns the unblock, and what is today's ETA/fallback?"
    if t in ("STORY_STALLED", "NO_PROGRESS", "SPRINT_NOT_STARTED"):
        return f"What is the next concrete step on {key}, and when will it move to the next status?"
    if t in ("QA_BOTTLENECK",):
        return f"What is blocking QA for {key}, and what can be unblocked today?"
    if t in ("SCOPE_CREEP", "SCOPE_CREEP_HIGH"):
        return f"Was {key}/new scope agreed, and what will be traded out to protect the sprint goal?"
    if t in ("DUE_DATE_RISK", "OVERDUE_ISSUE"):
        return f"Can {key} still hit its due date, and what help is needed today?"
    if t in ("UNASSIGNED_WORK", "ASSIGNEE_OVERLOAD"):
        return f"Who is the clear owner for {key}, and is workload balanced to finish it?"
    return f"What is the next action on {key}, and what support is needed?"


def _dsm_payload(snapshot: dict, profile_slug: str) -> dict:
    risks = snapshot.get("risks") or []
    active = [r for r in risks if (r.get("decision") or {}).get("status") != "resolved"]
    active.sort(key=lambda r: (-(r.get("risk_score") or 0), (r.get("issue_key") or "")))
    actions = [a for a in (snapshot.get("mitigation_actions") or []) if a.get("status") != "done"]
    register = [i for i in (snapshot.get("risk_register") or []) if not i.get("closed_at") and i.get("status") != "resolved"]
    delta = snapshot.get("changes_since_last_sync") or {}
    predictability = snapshot.get("predictability") or []
    flow = snapshot.get("flow_metrics") or []

    questions = []
    seen = set()
    for r in active:
        key = r.get("issue_key") or r.get("risk_id") or r.get("summary")
        qid = (r.get("risk_id") or key, r.get("type"))
        if qid in seen:
            continue
        seen.add(qid)
        questions.append({
            "ticket_key": r.get("issue_key"),
            "sprint_name": r.get("sprint_name") or r.get("sprint_key"),
            "owner": r.get("assignee") or (r.get("decision") or {}).get("owner") or "Unassigned",
            "risk_type": r.get("type"),
            "severity": r.get("severity"),
            "age_days": r.get("age_days"),
            "reason": r.get("summary") or r.get("recommendation") or "",
            "question": _question_for_risk(r),
            "source": "risk",
        })
    for a in actions:
        qid = ("action", a.get("id"))
        if qid in seen:
            continue
        seen.add(qid)
        questions.append({
            "ticket_key": a.get("issue_key"),
            "sprint_name": a.get("sprint_key"),
            "owner": a.get("owner") or "Unassigned",
            "risk_type": "ACTION_DUE",
            "severity": "MEDIUM",
            "age_days": None,
            "reason": a.get("text") or "Open mitigation action",
            "question": f"Can we close action '{a.get('text')}' for {a.get('issue_key') or 'this sprint'} today? Owner: {a.get('owner') or 'unassigned'}.",
            "source": "action",
        })

    brief = [f"Active risks: {len(active)} (new: {delta.get('new_count', 0)}, resolved since last sync: {delta.get('resolved_count', 0)})."]
    if predictability:
        p = predictability[0]
        brief.append(f"Sprint {p.get('sprint_name')}: {p.get('done_sp',0)}/{p.get('committed_sp_now',0)} SP done, remaining {p.get('remaining_sp',0)} SP, say/do {p.get('say_do_pct')}%.")
    blocked = [r for r in active if r.get("type") in ("BLOCKED_DEPENDENCY", "EXTERNAL_DEPENDENCY")]
    if blocked:
        brief.append(f"Blocked dependencies: {len(blocked)} (top: {', '.join([b.get('issue_key') or b.get('summary','')[:30] for b in blocked[:3]])}).")
    if actions:
        brief.append(f"Open mitigation actions: {len(actions)}; overdue register items: {len([i for i in register if i.get('due_date')])}.")
    if flow:
        qa = sum((f.get("qa_aging_count") or 0) for f in flow)
        if qa:
            brief.append(f"QA aging items: {qa} (check flow bottlenecks).")

    focus = [{"ticket_key": r.get("issue_key"), "owner": r.get("assignee") or "Unassigned", "severity": r.get("severity"), "summary": r.get("summary") or r.get("type"), "why": r.get("type")} for r in active[:3]]
    return {"profile": profile_slug, "last_sync": snapshot.get("last_sync"), "overall_brief": brief, "focus_items": focus, "questions": questions[:12], "open_actions": actions}


@router.get("/api/report/dsm")
def dsm_report(request: Request):
    row, error = _auth(request)
    if error:
        return error
    snapshot, _ = _get_or_refresh_snapshot(row, allow_stale=True)
    return _dsm_payload(snapshot, row.get("slug"))


@router.get("/api/report/dsm.html")
def dsm_report_html(request: Request):
    row, error = _auth(request)
    if error:
        return error
    snapshot, _ = _get_or_refresh_snapshot(row, allow_stale=True)
    p = _dsm_payload(snapshot, row.get("slug"))
    def esc(s):
        return str(s or "").replace("&","&amp;").replace("<","&lt;").replace(">","&gt;")
    brief = "".join(f"<li>{esc(x)}</li>" for x in p.get("overall_brief") or [])
    qs = "".join(f"<li><b>{esc(q.get('ticket_key') or 'No ticket')}</b> ({esc(q.get('owner'))}, {esc(q.get('severity'))}) — {esc(q.get('question'))}<br><span class='muted'>{esc(q.get('reason'))}</span></li>" for q in p.get("questions") or [])
    html = f"""<!doctype html><html><head><meta charset='utf-8'><title>DSM Brief - {esc(p.get('profile'))}</title>
<style>body{{font-family:Inter,system-ui,sans-serif;margin:32px;color:#18181b}} h1{{margin:0 0 4px}} .muted{{color:#71717a}} .card{{border:1px solid #e4e4e7;border-radius:10px;padding:16px;margin:16px 0}} ul{{margin:8px 0 0 20px}} li{{margin:8px 0}}</style></head>
<body><h1>DSM Brief</h1><div class='muted'>Profile: {esc(p.get('profile'))} · Last sync: {esc(p.get('last_sync'))}</div>
<div class='card'><h3>Overall brief</h3><ul>{brief or '<li>No data</li>'}</ul></div>
<div class='card'><h3>Questions to ask (with ticket #)</h3><ol>{qs or '<li>No questions</li>'}</ol></div>
</body></html>"""
    return HTMLResponse(html)
