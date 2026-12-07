// Port of performance_domain/models.py: one interface per table (performance_domain_<model>).
import type { TimeStampedModel } from '../people_domain/models.js'

/** performance_domain_monthlymilestone (unique employee + month; no Meta.ordering) */
export interface MonthlyMilestone extends TimeStampedModel {
  uuid: string
  employee_id: string
  team_id: string | null
  /** DateField: "YYYY-MM-DD" */
  month: string
  target: number
  status: string
  note: string
  reason: string
  approver_id: string | null
  version: number
  history: unknown[]
}

/** PerformanceReview.Status */
export const PerformanceReview_Status = {
  draft: 'Bản nháp',
  finalized: 'Đã chốt',
  acknowledged: 'Đã xác nhận',
} as const
export const Status = PerformanceReview_Status

/** performance_domain_performancereview (Meta.ordering ["-month", "employee__employee_code"]) */
export interface PerformanceReview extends TimeStampedModel {
  uuid: string
  employee_id: string
  team_id: string
  leader_id: string
  month: string
  status: string
  /** numeric(5,2) text or null */
  total_score: string | null
  leader_comment: string
  employee_feedback: string
  finalized_at: string | null
  acknowledged_at: string | null
  version: number
}

export const PerformanceReview_permissions: [string, string][] = [
  ['manage_team_reviews', 'Create and score reviews in led teams'],
  ['view_company_reviews', 'Read company performance reviews'],
  ['reopen_reviews', 'Reopen finalized reviews'],
  ['view_own_reviews', 'Read and acknowledge own finalized reviews'],
]

/** performance_domain_performancekpi (Meta.ordering ["position", "uuid"]) */
export interface PerformanceKPI {
  uuid: string
  review_id: string
  position: number
  title: string
  description: string
  /** numeric(5,2) text */
  weight: string
  completion: string | null
  comment: string
}

/** performance_domain_performancereviewrevision (Meta.ordering ["created_at"]) */
export interface PerformanceReviewRevision {
  uuid: string
  review_id: string
  actor_id: number
  event: string
  reason: string
  snapshot: Record<string, unknown>
  created_at: string
}

/** get_status_display() */
export const get_status_display = (review: Pick<PerformanceReview, 'status'>): string =>
  (PerformanceReview_Status as Record<string, string>)[review.status] ?? review.status
