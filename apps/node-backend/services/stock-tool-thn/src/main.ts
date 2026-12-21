// npm start: the real tool. config.json says where ERP is; POS keys are typed in on the page and kept in data/keys.
// The tool is put on ERP's own host (behind its proxy, under /kho/), so a person signed in to ERP is signed in here.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { erp_at } from './erp.js'
import { start } from './start.js'

const home = resolve(import.meta.dirname, '..')
const c = JSON.parse(readFileSync(process.env.STOCK_TOOL_CONFIG ?? resolve(home, 'config.json'), 'utf8'))
for (const f of ['port', 'every_minutes', 'low_days']) if (!(Number.isFinite(c[f]) && c[f] > 0)) throw new Error('Cấu hình sai: ' + f)
start({ data: resolve(home, 'data'), port: c.port, every_ms: c.every_minutes * 60_000, low_days: c.low_days, cookie: c.erp_cookie, home: c.erp_home, frames: c.frame_origins, erp: erp_at(c.erp_url, c.erp_origin, c.erp_signing) })
