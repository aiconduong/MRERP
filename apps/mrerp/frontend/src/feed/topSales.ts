import { request } from '../api'

// User 04/12/2026 (ADR-0135): "Top doanh số" on Bảng tin is the company Ads revenue ranking of Đánh giá & Đổi thưởng,
// shown as three names and their Team. It never blocks the feed: it loads after the posts, and any failure hides it.
// ADR-0160: sales_tier is the 100M tier of the person's sales (no exact amount reaches the browser).
export type TopSeller = { employee_uuid: string; employee_code: string; display_name: string; team_name: string | null; rank: number; sales_tier?: string | null }
type SnapshotRow = { employee_uuid: string; employee_code: string; display_name: string; rank: number | null; has_sales: boolean; sales_tier: string | null; teams: { team_name: string; sales_tier: string | null }[] }
type Snapshot = { data: { results: SnapshotRow[] } | null; stale: boolean }

const HOUR = 60 * 60 * 1000
const storeKey = (viewer: string) => `mrerp-feed-top-sales:v2:${viewer}`

function fromSnapshot(rows: SnapshotRow[]): TopSeller[] {
  return rows.filter((row) => row.rank !== null && row.has_sales).slice(0, 3).map((row) => {
    const sold = row.teams.filter((team) => team.sales_tier !== null).sort((a, b) => Number(b.sales_tier) - Number(a.sales_tier))
    return { employee_uuid: row.employee_uuid, employee_code: row.employee_code, display_name: row.display_name, team_name: sold[0]?.team_name ?? null, rank: row.rank as number, sales_tier: row.sales_tier }
  })
}

/** ERP's own published ranking first; otherwise CRM's shared top three, asked at most once an hour per browser. */
export async function loadTopSales(viewer: string, month = new Date().toLocaleDateString('sv-SE').slice(0, 7)): Promise<TopSeller[]> {
  try {
    const snapshot = await request<Snapshot>(`/api/v1/rewards/ranking-snapshot/?${new URLSearchParams({ month, kind: 'ads', sort: 'revenue' })}`)
    if (snapshot.data && !snapshot.stale) return fromSnapshot(snapshot.data.results)
  } catch { /* fall back to CRM */ }
  try {
    const kept = JSON.parse(window.localStorage.getItem(storeKey(viewer)) ?? 'null') as { month: string; at: number; rows: TopSeller[] } | null
    if (kept && kept.month === month && Date.now() - kept.at < HOUR && Array.isArray(kept.rows)) return kept.rows
  } catch { /* unreadable copy: ask again */ }
  const live = await request<{ results: TopSeller[] }>(`/api/v1/crm/rewards-leaderboard/?${new URLSearchParams({ month, report_source: 'facebook_sheet', top: '3' })}`)
  try { window.localStorage.setItem(storeKey(viewer), JSON.stringify({ month, at: Date.now(), rows: live.results })) } catch { /* this page only */ }
  return live.results
}
