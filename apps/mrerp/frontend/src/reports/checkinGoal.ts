// The "Check-in" of Lịch: an event that repeats, and leads to Check-in in Báo cáo. It asks for no report (ADR 20261225).
import type { ReportKind } from './api'

/** What to open in Báo cáo: one report, the writer of a period, or Check-in. */
export type ReportGoal = { uuid?: string; write?: { kind: ReportKind; start: string }; place?: 'checkin' }
/** A check-in repeats by day, week or month. */
export const isCheckinFreq = (freq?: string | null) => freq === 'daily' || freq === 'weekly' || freq === 'monthly'
