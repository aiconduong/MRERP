// crm_domain/webcake_history_status.py — verified Landing status enum, limited to explicit history backfill.
// Provider UI: main.f48b1d96.js / ListFormData.21e1fc13.js (12 Nov 2026).
// Do not rewrite provider status to zero or invent webhook evidence.

// New, submitted, shipped, delivered, packing, pending, waiting,
// waiting print, printed, received money, waiting submission to POS.
export const HISTORY_SUBMITTED_STATUSES: ReadonlySet<number> = new Set([0, 1, 2, 3, 8, 9, 11, 12, 13, 16, 17])
export const HISTORY_REVIEW_STATUSES: ReadonlySet<number> = new Set([4, 5, 6, 15])

/** `type(status) is int`: JSON integers only (not bools, not floats such as 1.5). */
export function history_status_issue(data: Record<string, any>): string | null {
  if (data.is_draft === true) return 'draft_form'
  const status = data.status
  if (data.is_draft !== false || typeof status !== 'number' || !Number.isInteger(status)) return 'unknown_source_status'
  if (HISTORY_REVIEW_STATUSES.has(status)) return 'source_status_review'
  if (!HISTORY_SUBMITTED_STATUSES.has(status)) return 'unknown_source_status'
  return null
}
