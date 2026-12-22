// Helpers for the ranking boards (user 04/12/2026 redesign).
export const money = (value: string | number | null | undefined) => value === null || value === undefined || value === '' ? '—' : Number(value).toLocaleString('vi-VN', { maximumFractionDigits: 0 })

export function initials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (!words.length) return '?'
  return (words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words[words.length - 1][0]).toLocaleUpperCase('vi')
}

export const matchesSearch = (query: string, ...values: string[]) => !query || values.join(' ').toLocaleLowerCase('vi').includes(query.trim().toLocaleLowerCase('vi'))

/**
 * ADR-0160 (user 16/12/2026): money on the ranking is a 100M tier, never the exact amount. The server sends the tier
 * floor ("0", "100000000", "1200000000"); this turns it into "Dưới 100M", "100M+", "1,2B+".
 */
export function tierLabel(tier: string | null | undefined, { loss = false, sales = true }: { loss?: boolean; sales?: boolean } = {}): string {
  if (loss) return 'Lỗ'
  if (tier === null || tier === undefined || tier === '') return '—'
  const n = Number(tier)
  if (!Number.isFinite(n)) return '—'
  if (n < 100_000_000) return sales ? 'Dưới 100M' : '< 100M'
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}B+`
  return `${Math.round(n / 1_000_000)}M+`
}

/** Distance between two tiers, as "−300M" or "−1,2B" (0 means same tier). */
export function tierGap(diff: number): string {
  if (diff <= 0) return 'Cùng mốc'
  return diff >= 1_000_000_000 ? `−${(diff / 1_000_000_000).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}B` : `−${Math.round(diff / 1_000_000)}M`
}

/** User 17/12/2026: every ranking board shows the top 15; CEO and admin see the top 20. */
export const RANK_LIMIT = 15, RANK_LIMIT_WIDE = 20
export const rankLimit = (s: { rank?: string; capabilities?: string[] }) => s.rank === 'ceo' || !!s.capabilities?.includes('people_domain.view_people_admin_panel') ? RANK_LIMIT_WIDE : RANK_LIMIT
