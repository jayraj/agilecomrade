import type { DsmAiBrief, DsmPriorityAction } from '../../api/endpoints'

export interface DeveloperQuestions {
  developer: string
  ticket_key: string | null
  questions: string[]
}

export interface StructuredBrief {
  health: string
  risks: string[]
  priorityActions: DsmPriorityAction[]
  meetingQuestions: string[]
  developerQuestions: DeveloperQuestions[]
  closing: string
  isAi: boolean
  fallbackReason?: string | null
}

const cleanLines = (value: unknown, limit: number): string[] => {
  if (!Array.isArray(value)) return []
  const lines: string[] = []
  for (const item of value) {
    const text = typeof item === 'string' ? item : ''
    const line = text.replace(/\s+/g, ' ').trim()
    if (line && !lines.includes(line)) lines.push(line)
    if (lines.length >= limit) break
  }
  return lines
}

/** Group legacy ticket-linked questions by developer when AI is unavailable. */
export const groupDeveloperQuestions = (
  questions: Array<{ owner?: string | null; ticket_key?: string | null; question: string }>,
  limit = 8,
): DeveloperQuestions[] => {
  const groups = new Map<string, DeveloperQuestions>()
  for (const question of questions) {
    const developer = (question.owner || 'Unassigned').trim() || 'Unassigned'
    const ticketKey = question.ticket_key?.trim() || null
    const key = `${developer}|${ticketKey || ''}`
    const group = groups.get(key) || { developer, ticket_key: ticketKey, questions: [] }
    if (question.question && !group.questions.includes(question.question) && group.questions.length < 3) {
      group.questions.push(question.question)
    }
    groups.set(key, group)
  }
  return [...groups.values()].slice(0, limit)
}

/** Normalise any AI brief (or its rule-based fallback) into the four sections. */
export const structureBrief = (brief: DsmAiBrief): StructuredBrief => {
  const risks = cleanLines(
    brief.risks?.length ? brief.risks : (brief.overall_brief || []).slice(1),
    6,
  )
  const meetingQuestions = cleanLines(
    brief.meeting_questions?.length
      ? brief.meeting_questions
      : (brief.questions || []).map((question) => question.question),
    6,
  )
  const developerQuestions = brief.developer_questions?.length
    ? brief.developer_questions.slice(0, 8).map((group) => ({
        developer: (group.developer || 'Unassigned').trim() || 'Unassigned',
        ticket_key: group.ticket_key?.trim() || null,
        questions: cleanLines(group.questions, 3),
      })).filter((group) => group.questions.length > 0)
    : groupDeveloperQuestions(brief.questions || [])

  return {
    health:
      (brief.overall_health || (brief.overall_brief || [])[0] || '').trim() ||
      'No sprint health data yet — run a sync.',
    risks,
    priorityActions: (brief.priority_actions || []).filter(
      (action) => action.action?.trim() && action.evidence?.trim(),
    ).slice(0, 5),
    meetingQuestions,
    developerQuestions,
    closing: (brief.closing || '').trim(),
    isAi: brief.source === 'ai',
    fallbackReason: brief.fallback_reason,
  }
}

/** Plain-text export for Copy / share. */
export const briefToText = (brief: StructuredBrief, title: string): string => {
  const lines = [title, '', 'Overall health', brief.health, '', 'Risks']
  lines.push(...(brief.risks.length ? brief.risks.map((risk) => `- ${risk}`) : ['- None detected.']))
  lines.push('', "Today's priority actions")
  lines.push(
    ...(brief.priorityActions.length
      ? brief.priorityActions.map((action) =>
          `- [${action.priority.toUpperCase()}] ${action.action} — ${action.owner}${action.ticket_key ? ` (${action.ticket_key})` : ''}\n  Evidence: ${action.evidence}`,
        )
      : ['- No immediate actions suggested.']),
  )
  lines.push('', 'Questions to ask in the DSM meeting')
  lines.push(
    ...(brief.meetingQuestions.length
      ? brief.meetingQuestions.map((question, index) => `${index + 1}. ${question}`)
      : ['No questions generated.']),
  )
  lines.push('', 'Questions for developers')
  for (const group of brief.developerQuestions) {
    lines.push(`${group.developer}${group.ticket_key ? ` (${group.ticket_key})` : ''}:`)
    group.questions.forEach((question) => lines.push(`  - ${question}`))
  }
  if (!brief.developerQuestions.length) lines.push('No developer questions generated.')
  if (brief.closing) lines.push('', brief.closing)
  return lines.join('\n')
}
