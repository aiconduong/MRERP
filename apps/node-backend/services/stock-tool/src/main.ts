// npm start: the real tool. config.json says where ERP is; POS keys are typed in on the page and kept in data/keys.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { erp_at } from './erp.js'
import { start } from './start.js'

const home = resolve(import.meta.dirname, '..')
const c = JSON.parse(readFileSync(process.env.STOCK_TOOL_CONFIG ?? resolve(home, 'config.json'), 'utf8'))
for (const f of ['port', 'every_minutes', 'low_days']) if (!(Number.isFinite(c[f]) && c[f] > 0)) throw new Error('Cấu hình sai: ' + f)
if (typeof c.secure_cookie !== 'boolean') throw new Error('Cấu hình sai: secure_cookie')
start({ data: resolve(home, 'data'), port: c.port, every_ms: c.every_minutes * 60_000, low_days: c.low_days, secure: c.secure_cookie, erp: erp_at(c.erp_url, c.erp_origin, c.erp_signing) })
