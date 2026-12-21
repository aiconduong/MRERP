// Puts the pieces together: the POS reader, the store, the timer and the page.
import { resolve } from 'node:path'
import { _get, delete_key, read_key, save_key } from '../../../packages/crm/src/domain/pos_client.js'
import { read_moves, read_orders, read_shops, read_stock } from '../../../packages/crm/src/domain/stock_pos.js'
import type { Erp } from './erp.js'
import { paced } from './pace.js'
import { type Pos, code_of, open_tool } from './tool.js'
import { type Quick, web } from './web.js'

export function start(o: { data: string; port: number; every_ms: number; low_days: number; erp: Erp; cookie?: string; home?: string; frames?: string[]; get?: typeof _get; quick?: Quick[]; repeat_hours?: number; retry_ms?: number }) {
  process.env.POS_KEYS_DIR = resolve(o.data, 'keys') // one private file per POS, the same way CRM keeps its keys
  const get = paced(o.get ?? _get)
  const key = async (pos: Pos) => { const k = await read_key(pos.id); if (!k) throw new Error('auth_required'); return k }
  const tool = open_tool(resolve(o.data, 'stock.sqlite3'), {
    stock: async p => read_stock(await key(p), p.shop, get),
    orders: async (p, start, end) => read_orders(await key(p), p.shop, start, end, get),
    moves: async (p, start, end) => read_moves(await key(p), p.shop, start, end, get),
  }, o)
  let busy = false, again = false
  async function turn(connected = false) { // one reading at a time; a POS connected meanwhile is read right after
    if (busy) { again ||= connected; return }
    busy = true
    do {
      const all = connected || again
      again = false
      try { await (all ? tool.read_all : tool.tick)(Date.now()) } catch (e) { console.error('Lỗi một lượt đọc, lượt sau đọc lại:', code_of(e)) }
      connected = false
    } while (again)
    busy = false
  }
  web(tool, o.erp, { save: save_key, remove: delete_key, shops: k => read_shops(k, get) }, { cookie: o.cookie, home: o.home, frames: o.frames, quick: o.quick, after_connect: () => void turn(true) }).listen(o.port, '127.0.0.1')
  setInterval(() => void turn(), Math.min(o.every_ms, 60_000) / 4)
  void turn()
  return tool
}
