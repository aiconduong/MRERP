// crm_domain/team_month.py

/** First and last day of the month of `day` (ISO 'YYYY-MM-DD'). */
export function month_bounds(day: string): [string, string] {
  const y = +day.slice(0, 4), m = +day.slice(5, 7)
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const ym = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`
  return [`${ym}-01`, `${ym}-${String(last).padStart(2, '0')}`]
}
