// Đo Báo cáo chi phí (report_cpqc) trên Node CRM cho bench/run.sh: cùng việc với crm_django.py.
// Đọc ngữ cảnh CEO ở /tmp/bench-ctx.json, kỳ ở FROM/TO. Mỗi Team chạy 5 lần, bỏ lần đầu, in trung vị (ms).
import { readFileSync } from 'node:fs'
import { runWith, memoryCache } from '/srv/packages/core/src/index.ts'
import { crmProduct } from '/srv/services/workers/src/products.ts'
const s = crmProduct()
const ctx = JSON.parse(readFileSync('/tmp/bench-ctx.json', 'utf8'))
const out: Record<string, any> = {}
await runWith({ db: s.db, cache: memoryCache(), config: s.config, enqueue: async () => {} } as any, async () => {
  const { unrestricted } = await import('/srv/packages/crm/src/domain/history_access.ts')
  const { with_google_units } = await import('/srv/packages/crm/src/domain/ads_units.ts')
  const { report_cpqc } = await import('/srv/packages/crm/src/domain/cpqc.ts')
  ctx.history_unrestricted = unrestricted(ctx)
  try { await with_google_units(ctx) } catch { /* như Python */ }
  for (const t of ctx.teams) {
    const ts: number[] = []
    try {
      let r: any
      for (let i = 0; i < 5; i++) {
        const t0 = performance.now()
        r = await report_cpqc({ report_source: 'facebook_sheet', from: process.env.FROM, to: process.env.TO, team: t.uuid }, ctx)
        ts.push(performance.now() - t0)
      }
      const sorted = ts.slice(1).sort((a, b) => a - b)
      out[t.name] = { ms: sorted[Math.floor(sorted.length / 2)], rows: JSON.stringify(r).length }
    } catch (e: any) { out[t.name] = { err: e?.name } }
  }
})
process.stdout.write('@@S3CMP@@' + JSON.stringify(out) + String.fromCharCode(10), () => process.exit(0))
