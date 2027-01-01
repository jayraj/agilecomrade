import { api } from './client'
import type {
  Blocker,
  FollowupMessage,
  Mitigation,
  MitigationResponse,
  NextSprintAnalysis,
  NextSprintIssue,
  ProfileConfig,
  RaidDuplicateCandidate,
  RaidExportRow,
  RaidItem,
  RaidItemCreateResponse,
  RaidItemInput,
  RiskDecision,
  RiskDecisionStatus,
  Snapshot,
  TestConfigResult,
} from './types'

// ------------------------------------------------------------------ //
// Unauthenticated endpoints
// ------------------------------------------------------------------ //
export const apiConfigDefaults = async (): Promise<{
  provider_options: string[]
  default_models: Record<string, string>
  defaults: { jira_cloud_url: string; jira_projects: string; llm_provider: string; llm_model: string }
}> => (await api.get('/api/config-defaults')).data

export const apiCreateProfile = async (body: Record<string, unknown>): Promise<{
  status: string
  profile: ProfileConfig
  access_token: string
}> => (await api.post('/api/profiles', body)).data

export const apiTestConfig = async (body: Record<string, unknown>): Promise<{
  status: string
  result: TestConfigResult
}> => (await api.post('/api/test-config', body)).data

// ------------------------------------------------------------------ //
// Profile-gated (auth headers attached by interceptor)
// ------------------------------------------------------------------ //
export const apiSnapshot = async (): Promise<Snapshot> => (await api.get('/api/snapshot')).data
export const apiSyncNow = async (): Promise<{ status: string; risks_found: number; last_sync: string }> =>
  (await api.post('/api/sync-now')).data

export const apiGetProfile = async (slug: string): Promise<{ status: string; profile: ProfileConfig }> =>
  (await api.get(`/api/profiles/${slug}`)).data

export const apiUpdateProfile = async (
  slug: string,
  body: Record<string, unknown>,
): Promise<{ status: string; profile: ProfileConfig; access_token?: string | null }> =>
  (await api.put(`/api/profiles/${slug}`, body)).data

export const apiDeleteProfile = async (slug: string): Promise<{ status: string }> =>
  (await api.delete(`/api/profiles/${slug}`)).data

export const apiGenerateMitigations = async (sprintKey: string): Promise<MitigationResponse> => {
  const data = (await api.post('/api/generate-mitigations', { sprint_key: sprintKey })).data
  data.mitigations?.forEach((m: Mitigation) => {
    if (m.ai_used) {
      console.info(
        `[Agile Comrade] AI mitigation | source=LLM | provider=${m.llm?.provider ?? '?'} | sprint=${m.sprint_key}`,
      )
    } else {
      console.warn(
        `[Agile Comrade] AI mitigation | source=rule-based | provider=${m.llm?.provider ?? '?'} | error=${m.error ?? 'unknown'}`,
      )
    }
  })
  return data
}

export const apiNextSprintIssues = async (projectKey: string): Promise<{ issues: NextSprintIssue[] }> =>
  (await api.post('/api/next-sprint-issues', { project_key: projectKey })).data

export const apiNextSprintRisks = async (projectKey: string): Promise<NextSprintAnalysis> => {
  const data = (await api.post('/api/next-sprint-risks', { project_key: projectKey })).data
  if (data.ai_used) {
    console.info(
      `[Agile Comrade] AI next-sprint | source=LLM | provider=${data.llm?.provider ?? '?'} | project=${projectKey}`,
    )
  } else {
    console.warn(
      `[Agile Comrade] AI next-sprint | source=rule-based | provider=${data.llm?.provider ?? '?'} | error=${data.error ?? 'unknown'}`,
    )
  }
  return data
}

export const apiGenerateFollowup = async (
  issueKey: string,
  blocker?: Blocker,
): Promise<FollowupMessage> =>
  (
    await api.post('/api/generate-followup-message', {
      issue_key: issueKey,
      blocker: blocker ?? null,
    })
  ).data

export const apiSetRiskDecision = async (
  riskId: string,
  body: { status: RiskDecisionStatus; note?: string; owner?: string; follow_up_date?: string },
): Promise<{ status: string; risk_id: string; decision: RiskDecision }> =>
  (await api.post('/api/risk-decision', { risk_id: riskId, ...body })).data

export const apiCreateRaidItem = async (
  body: RaidItemInput,
): Promise<RaidItemCreateResponse> => (await api.post('/api/raid-items', body)).data

export const apiUpdateRaidItem = async (
  id: string,
  body: Partial<RaidItemInput>,
): Promise<{
  status: 'updated' | 'possible_duplicate'
  item?: RaidItem
  candidates?: RaidDuplicateCandidate[]
  message?: string
}> => (await api.patch(`/api/raid-items/${encodeURIComponent(id)}`, body)).data

export const apiDeleteRaidItem = async (id: string): Promise<{ status: string; id: string }> =>
  (await api.delete(`/api/raid-items/${encodeURIComponent(id)}`)).data

export const apiExportRaidExcel = async (rows: RaidExportRow[]): Promise<Blob> =>
  (await api.post('/api/raid-export', { rows }, { responseType: 'blob', timeout: 30000 })).data

export interface DsmDeveloperQuestions {
  developer: string
  ticket_key?: string | null
  questions: string[]
}

export interface DsmPriorityAction {
  priority: 'now' | 'today' | 'watch'
  ticket_key?: string | null
  owner: string
  action: string
  evidence: string
}

export interface DsmAiBrief {
  status: string
  source?: string
  fallback_reason?: string | null
  ai_used?: boolean
  llm?: { provider: string; model: string; base_url?: string | null }
  prompt?: string
  raw_response?: string
  /** AI-generated four-section brief. */
  overall_health?: string
  risks?: string[]
  priority_actions?: DsmPriorityAction[]
  meeting_questions?: string[]
  developer_questions?: DsmDeveloperQuestions[]
  /** Legacy fields kept for older consumers and derived from the sections. */
  overall_brief?: string[]
  questions?: Array<{ ticket_key?: string | null; owner?: string; question: string; why?: string }>
  closing?: string
}

export const apiDsmReportAi = async (): Promise<DsmAiBrief> =>
  (await api.post('/api/report/dsm/ai')).data


export const apiListMyProfiles = async (): Promise<{
  status: string
  profiles: ProfileConfig[]
  active_profile_slug?: string | null
  user?: { email?: string; id?: string; is_demo?: boolean }
  warning?: string
}> =>
  (await api.get('/api/profiles/mine/list')).data

export const apiSetActiveProfile = async (slug: string): Promise<{ status: string; slug: string; persisted?: boolean }> =>
  (await api.put('/api/profiles/mine/active', { slug })).data

export const apiClaimProfile = async (
  slug: string,
  accessToken?: string,
): Promise<{ status: string; profile: any }> =>
  (
    await api.post(
      `/api/profiles/${encodeURIComponent(slug)}/claim`,
      accessToken ? { access_token: accessToken } : {},
    )
  ).data
