// ADR-0160 (user 16/12/2026: "không hiển thị số liệu trực tiếp mà là chia theo mốc … đều 100M"): the Ads ranking
// shows sales, ad cost and profit as 100-million-đồng tiers (100M+, 200M+ … 1B+, 1,1B+), never the exact amount.
// The server sends only the tier, so the exact number never leaves it (frontend is not a security fence).

export const TIER_STEP = 100_000_000

/** Floor of a non-negative amount to the 100M tier, as an integer string ("0" means under 100M); null stays null. */
export function money_tier(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  if (!Number.isFinite(n)) return null
  if (n < 0) return null
  return String(Math.floor(n / TIER_STEP) * TIER_STEP)
}

/** One ranking row with tiers instead of amounts: sales_tier, ad_cost_tier, profit_tier (null and loss=true below zero). */
export function tier_ranking_row(row: Record<string, any>): Record<string, any> {
  const { sales, ad_cost, profit, teams, ...rest } = row
  const loss = profit !== null && profit !== undefined && Number(profit) < 0
  return {
    ...rest,
    // Whether there is any sale: "under 100M" and "no sales" both have tier "0".
    has_sales: sales !== null && sales !== undefined && Number(sales) > 0,
    sales_tier: money_tier(sales),
    ad_cost_tier: money_tier(ad_cost),
    profit_tier: loss ? null : money_tier(profit),
    loss,
    teams: Array.isArray(teams)
      ? teams.map(({ sales: s, ad_cost: c, ...t }: Record<string, any>) => ({ ...t, sales_tier: money_tier(s), ad_cost_tier: money_tier(c) }))
      : teams,
  }
}

/** A ranking payload ({..., results}) with every row tiered. */
export function tier_ranking(payload: any): any {
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.results)) return payload
  return { ...payload, tiered: true, results: payload.results.map(tier_ranking_row) }
}
