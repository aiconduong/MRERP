// ADR-0164: phép cộng dồn. Pure rule; clock_domain/views.ts feeds it with what each earlier month of the year took.

/** From `from` on an official person earns `perMonth` day(s) of paid leave a month, unused days carry to the next month,
 *  and every 1 January starts again at 0. Before `from`: one day a month, nothing carried (user, 16/12/2026). */
export const CARRY_POLICY = { from: '2027-01', perMonth: 1 }

/** Paid leave available when `month` opens.
 *  `takes[k]` = leave days Bảng công used in month k+1 of the same year (January first), months before `month` only.
 *  `officialSince` (YYYY-MM-DD) = the day the person became official, null when not known (then: from January).
 *  Returns opening (days this month may pay), earned (days added this year so far), used (days paid before this month). */
export function leaveOpening(o: { month: string; official: boolean; officialSince: string | null; takes: number[] }): { opening: number; earned: number; used: number } {
  if (!o.official) return { opening: 0, earned: 0, used: 0 }
  if (o.month < CARRY_POLICY.from) return { opening: CARRY_POLICY.perMonth, earned: CARRY_POLICY.perMonth, used: 0 }
  const year = o.month.slice(0, 4), m = Number(o.month.slice(5, 7)), since = o.officialSince?.slice(0, 7) ?? ''
  const first = since.slice(0, 4) === year ? Number(since.slice(5, 7)) : since.slice(0, 4) > year ? 13 : 1
  let left = 0, used = 0
  for (let k = 1; k < m; k++) {
    if (k >= first) left += CARRY_POLICY.perMonth
    const paid = Math.min(o.takes[k - 1] ?? 0, left)
    left -= paid; used += paid
  }
  if (m >= first) left += CARRY_POLICY.perMonth
  return { opening: left, earned: Math.max(0, m - first + 1) * CARRY_POLICY.perMonth, used }
}
