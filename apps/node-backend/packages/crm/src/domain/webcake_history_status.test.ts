// Not in the Python suite as its own file: the status rules of history_status_issue.
import { describe, expect, it } from 'vitest'
import { history_status_issue } from './webcake_history_status.js'

describe('webcake_history_status', () => {
  it('classifies Landing statuses', () => {
    expect(history_status_issue({ is_draft: true, status: 1 })).toBe('draft_form')
    expect(history_status_issue({ status: 1 })).toBe('unknown_source_status')
    expect(history_status_issue({ is_draft: false, status: '1' })).toBe('unknown_source_status')
    expect(history_status_issue({ is_draft: false, status: true })).toBe('unknown_source_status')
    expect(history_status_issue({ is_draft: false, status: 4 })).toBe('source_status_review')
    expect(history_status_issue({ is_draft: false, status: 7 })).toBe('unknown_source_status')
    expect(history_status_issue({ is_draft: false, status: 17 })).toBeNull()
  })
})
