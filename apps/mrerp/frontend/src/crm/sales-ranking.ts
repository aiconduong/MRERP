type Amount = string | number | null | undefined
type Row = { key: string; value?: Amount; ad_cost?: Amount; cost_complete?: boolean; ratio_applicable?: boolean }
export type SalesSort = 'revenue' | 'profit' | 'ratio'

function decimal(value: Amount): bigint | null {
  if (value == null || !/^\d+(\.\d{1,12})?$/.test(String(value))) return null
  const [whole, fraction = ''] = String(value).split('.')
  return BigInt(whole) * 1000000000000n + BigInt(fraction.padEnd(12, '0'))
}

/** Default to descending total-period revenue; optional cost-based modes require matching coverage. */
export function rankSales<T extends Row>(people: T[], daily?: Row[], mode: SalesSort = 'revenue', _provisional = false): T[] {
  const mismatched = new Set((daily ?? []).filter(row => (row.value == null) !== (row.ad_cost == null) || row.cost_complete === false).map(row => row.key))
  const score = (row: T) => {
    const sales = decimal(row.value), cost = decimal(row.ad_cost)
    if (mode === 'revenue') return sales === null ? null : { n: sales, d: 1n }
    if (sales == null || cost == null || row.ratio_applicable === false || row.cost_complete === false || mismatched.has(row.key)) return null
    if (mode === 'ratio') return sales === 0n ? null : { n: cost, d: sales }
    return { n: sales - cost, d: 1n }
  }
  return people.map((row, index) => ({ row, index, score: score(row) })).sort((a, b) => {
    if (a.score === null) return b.score === null ? a.index - b.index : 1
    if (b.score === null) return -1
    const left = a.score.n * b.score.d, right = b.score.n * a.score.d
    if (left === right) return a.index - b.index
    return mode === 'ratio' ? (left < right ? -1 : 1) : (left > right ? -1 : 1)
  }).map(item => item.row)
}
