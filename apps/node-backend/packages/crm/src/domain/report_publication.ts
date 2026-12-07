// crm_domain/report_publication.py — transactional outbox: only published reports invalidate rankings.
import { pyDateFromIso } from '../../../core/src/extra/crm-sheet-a-pyio.js'
import { get_or_create } from './models.js'

const pad = (n: number) => String(n).padStart(2, '0')

export async function record_publication(kind: string, source_id: unknown, start: unknown, end: unknown): Promise<void> {
  const s = pyDateFromIso(String(start))
  const e = pyDateFromIso(String(end))
  let y = +s.slice(0, 4), m = +s.slice(5, 7)
  while (`${String(y).padStart(4, '0')}-${pad(m)}-01` <= e) {
    const month = `${String(y).padStart(4, '0')}-${pad(m)}`
    await get_or_create('ReportPublication', { key: `${kind}:${source_id}:${month}` }, { defaults: { month } })
    if (m === 12) { y += 1; m = 1 } else m += 1
  }
}
