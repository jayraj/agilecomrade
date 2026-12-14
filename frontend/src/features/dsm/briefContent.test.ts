import { describe, expect, it } from 'vitest'
import { briefToText, structureBrief } from './briefContent'

describe('DSM brief content', () => {
  it('normalizes and includes evidence-backed priority actions in copied text', () => {
    const brief = structureBrief({
      status: 'ok',
      source: 'ai',
      overall_health: 'One high risk needs attention.',
      priority_actions: [
        {
          priority: 'now',
          ticket_key: 'AGE-12',
          owner: 'Priya',
          action: 'Agree on an unblock step.',
          evidence: 'No status change for 5 days',
        },
        {
          priority: 'today',
          owner: 'Unassigned',
          action: '',
          evidence: 'Missing action',
        },
      ],
    })

    expect(brief.priorityActions).toHaveLength(1)
    expect(briefToText(brief, 'DSM Brief')).toContain(
      '[NOW] Agree on an unblock step. — Priya (AGE-12)\n  Evidence: No status change for 5 days',
    )
  })
})
