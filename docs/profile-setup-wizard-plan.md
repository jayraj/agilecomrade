# Profile Setup Wizard Plan (Future)

## Goal

Make “Create profile” feel like a guided workspace setup (not a raw config form): the user names the workspace, connects a work-tracking tool (Jira now; Linear/ClickUp next), optionally connects an LLM, then tests and saves. The default path stays simple; advanced fields stay out of the way.

## Current baseline (why the change is needed)

- `/settings` currently shows one flat form (`ProfileForm`) mixing identity + Jira + LLM fields (`slug`, Jira URL/email/token/project keys/story-points field, LLM provider/model/key).
- Backend/profile model is Jira-specific (`jira_*`, `project_keys` in `config.py` / `profile_service.py` / `supabase_store`), and sync/risk logic reads Jira.
- Linear/ClickUp are not implemented in backend or data model today.

## Recommended UX (create flow)

### 1) Entry / framing
- When no profile exists (or user clicks “Create profile”), show a **setup wizard** instead of the flat form.
- Header: “Set up your workspace” + short trust line: “Connect your work tracker. AI is optional and only runs when you ask.”
- Show a compact stepper: `1. Workspace` → `2. Work tracker` → `3. AI assistant (optional)` → `4. Test & save`.
- Keep “Go to Dashboard” available, but primary action is setup.

### 2) Step 1 — Workspace (project space)
Purpose: name the space the dashboard represents.
- Fields:
  - **Workspace name** (new, user-facing; e.g. “Acme Sprint Ops”) — required.
  - **Profile slug** (auto-suggested from name, editable/advanced) — required, existing validation rules.
- Microcopy: “This is the space you’ll see on your dashboard. You can connect one work tracker to it.”
- UX: auto-generate slug (`acme-sprint-ops`), show inline availability/format hint; “Advanced: edit slug” collapsed by default.

### 3) Step 2 — Connect work tracker (main choice)
Purpose: pick the source of sprint data.
- Show 3 connector cards (radio/select-card pattern, single choice):
  - **Jira** — “Jira Cloud” — badge: `Available` (default selected).
  - **Linear** — badge: `Coming soon`.
  - **ClickUp** — badge: `Coming soon`.
- Card content: icon/logo mark, one-line description, status badge. Disabled cards are visible but not selectable (sets expectation without hiding roadmap).
- Selecting **Jira** reveals the Jira field set (the current Jira fields, grouped):
  - *Connection*: Jira Cloud URL, Jira email, Jira API token (password) + small “How to get an API token” link.
  - *Project scope*: Project keys (chips/input), Story points field (optional, under “Advanced”).
- Inline help/trust: “Credentials are encrypted at rest. Test before saving.”
- Validation per-step: can’t continue unless selected connector’s required fields pass client validation.

### 4) Step 3 — Connect AI assistant (optional)
Purpose: explicit, optional LLM setup.
- Toggle/card: “Enable AI insights (optional)”.
- If off: “You can still use rule-based risk tracking. Add AI later in Settings.”
- If on: show current LLM field set:
  - Provider (Gemini / OpenRouter), Model, API key (password).
- Microcopy reinforces human-in-loop: “AI runs only when you explicitly run it (or when auto-generate is enabled for Morning Brief).”
- “Skip for now” secondary action.

### 5) Step 4 — Test & save
Purpose: confidence before commit.
- Summary card: Workspace name/slug, connector (Jira + site + projects), AI (enabled/provider/model or “Not connected”).
- Actions:
  - **Test connection** (runs existing test-config; shows per-check result: auth, projects, story-points field, LLM).
  - **Save workspace** (primary; disabled until required tests/fields valid per chosen rule).
- On success: save profile, set active, show success state (“Workspace ready”), CTA “Go to dashboard”.
- On failure: keep data, show field-level/server error, allow retry.

## UI layout / component structure (fits existing design system)

- Reuse existing tokens/classes (`settings-*`, `form-grid`, `settings-btn-primary`, cards, badges). No Tailwind utilities.
- New/reshaped components (feature-local under `features/settings/`):
  - `ProfileSetupWizard` (create-mode container; step state)
  - `SetupStepper` (small step indicator)
  - `ConnectorCard` (selectable card: icon, label, description, `Available/Coming soon` badge)
  - `JiraConnectionFields` (extracted from current `ProfileForm` Jira section)
  - `LlmConnectionFields` (extracted from current LLM section)
  - `SetupReviewStep` (summary + test/save)
- `Settings.tsx` behavior:
  - existing saved profile → keep `SavedProfileCard` + edit mode.
  - no profile / create → render `ProfileSetupWizard` (instead of flat create form).
  - edit mode can remain the familiar form (or the same sectioned layout prefilled) to avoid disrupting existing users.
- Responsive: connector cards 3-up desktop / stacked mobile; form grids remain 2-col -> 1-col (existing pattern).
- Accessibility: stepper as `nav/ol` with current step, connector cards as radio group (`role="radiogroup"`/`radio` or real radios styled), errors `role="alert"` (already used), password fields `autoComplete="off"` (already used), buttons disabled+loading states.

## Data / technical plan (phased, minimal-risk)

### Phase 1 (now, no backend/schema break) — UI/UX restructure
- Frontend-only refactor of create flow into wizard/sections.
- Keep payload/fields identical to current API (`jira_*`, `llm_*`, `slug`).
- Linear/ClickUp shown as **disabled “Coming soon”** cards (no fake save).
- Add optional `workspace name` as UI-only for now *or* map to label if supported; otherwise derive display from slug and add name later. (Confirm before build.)
- Extract field sets so Jira/LLM are reusable.

### Phase 2 (when adding a real second connector) — data model
- Add `source_provider` (`jira` | `linear` | `clickup`, default `jira`) and provider-neutral connection fields / JSON config.
- Migrate existing rows as `jira`.
- `ProfileForm`/wizard renders field set by provider; backend validates per provider.
- `test-config` and snapshot/fetcher dispatch by provider.

### Phase 3 — Linear/ClickUp integrations
- Implement `LinearFetcher` / `ClickUpFetcher` behind a common interface returning the normalized sprint/issue shape the risk engine expects.
- Provider-specific auth (API key/OAuth as needed), project/space selection, and field mapping.
- Enable connector cards progressively (feature flag/env if needed).

## Edge cases / UX details to include
- “Skip AI” must be obvious (optional step).
- Preserve existing “Test Connection checks without saving; Save encrypts/stores” messaging.
- Handle stale-server-profile recovery (existing behavior) inside save step.
- Keep demo-login and existing profiles unaffected.
- Do not claim Linear/ClickUp work until Phase 3; show “Coming soon”.

## Suggested build order (when implementing)
1. Extract `JiraConnectionFields` / `LlmConnectionFields` from `ProfileForm` (no behavior change).
2. Build `ProfileSetupWizard` + stepper + connector cards (Jira available, others disabled).
3. Wire create mode in `Settings.tsx` to wizard; keep edit/view unchanged.
4. Add review/test/save step using existing `useProfileSettings` actions.
5. Polish copy/responsive/a11y; run frontend gates.

## Decisions to confirm before build
- Create flow only, or also redesign edit as sections?
- Show Linear/ClickUp as disabled “Coming soon” now (recommended) vs hide until ready?
- Add a real “Workspace name” field now (needs backend/storage) or keep slug as the name for Phase 1?
