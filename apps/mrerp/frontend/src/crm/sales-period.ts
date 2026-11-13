export function monthPeriod(month: string) {
  const [year, number] = month.split('-').map(Number)
  const last = new Date(Date.UTC(year, number, 0)).getUTCDate()
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` }
}

// The reporting calendar belongs to the selected period, never to sparse API rows.
export function salesSearch(search: string) {
  const params = new URLSearchParams(search)
  if (params.get('tab') === 'performance' || (params.get('view') && !['employee_day', 'product_day'].includes(params.get('view')!))) return search
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const anchor = params.get('from') || params.get('to') || today
  const period = monthPeriod(anchor.slice(0, 7))
  if (!params.get('from')) params.set('from', period.from)
  if (!params.get('to')) params.set('to', period.to)
  return `?${params}`
}
