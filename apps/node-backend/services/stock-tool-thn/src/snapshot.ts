// THN Kho: the copy of the stock tool in the THN look (the MRECOM tool is ../stock-tool and is not touched from here).
// npm run snapshot: a still picture of the tool for a place that cannot run it (the THN demo on Cloudflare): the page as
// plain files, and beside it the numbers as JSON that static.js reads where the page would have asked the server.
// It only reads: the store is copied first and the copy is asked, POS is never called, nothing in data/ is written.
// No customer's name, phone or address leaves, and of a tracking code only the last four characters (--tracking keeps
// the whole code). POS keys are in other files and are never opened here.
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync, backup } from 'node:sqlite'
import { type Scope, open_tool } from './tool.js'

const DAY = 86_400_000, CAP = 2000 // the most rows one view gives
const src = import.meta.dirname

/** Writes the picture of the store `file` into the folder `out`. Returns what it holds, and `leaked`: files that must not go out. */
export async function shoot(file: string, out: string, o: { now: number; tracking?: boolean }) {
  const { now } = o
  const temp = mkdtempSync(join(tmpdir(), 'kho-chup-')), copy = join(temp, 'stock.sqlite3')
  const source = new DatabaseSync(file, { readOnly: true })
  await backup(source, copy); source.close()
  const nobody = async (): Promise<never> => { throw new Error('upstream_unavailable') }
  const tool = open_tool(copy, { stock: nobody, orders: nobody, moves: nobody }, { every_ms: 9e15, low_days: 7 })

  const midnight = Math.floor((now + 7 * 3_600_000) / DAY) * DAY - 7 * 3_600_000, since = midnight - 29 * DAY // the 30 days the overview counts
  const view = (scope: Scope, tab: string, with_: { from?: number; to?: number; limit?: number } = {}): any => tool.view(scope, tab, { now, contacts: false, ...with_ })
  /** Every row of a list between two moments: a view gives 2000 at most, so a fuller stretch is asked in two halves. */
  function every(tab: string, from: number, to: number): any[] {
    const list: any[] = view(null, tab, { from, to, limit: CAP }).list
    if (list.length < CAP || to - from < 2) return list
    const half = Math.trunc((from + to) / 2)
    return [...every(tab, from, half), ...every(tab, half, to)]
  }
  const pos = tool.all_pos(), teams = [...new Map(pos.map(p => [p.team, p.team_name]))].map(([uuid, name], n) => ({ uuid, name, key: 't' + n }))
  const key_of = new Map(pos.map(p => [p.id, teams.find(t => t.uuid === p.team)!.key]))

  mkdirSync(join(out, 'data'), { recursive: true }); mkdirSync(join(out, 'fonts'), { recursive: true })
  for (const f of readdirSync(join(out, 'data'))) rmSync(join(out, 'data', f)) // a Team that is gone leaves no old file behind
  let bytes = 0
  const write = (name: string, value: unknown) => { const text = JSON.stringify(value); bytes += Buffer.byteLength(text); writeFileSync(join(out, 'data', name + '.json'), text) }

  // ---- the small screens, as the tool itself answers them: for every Team together, and for each one
  for (const [key, scope] of [['all', null], ...teams.map(t => [t.key, new Set([t.uuid])])] as [string, Scope][]) {
    for (const tab of ['home', 'stock', 'places', 'news', 'recon']) {
      const { read_at, ...answer } = view(scope, tab, tab === 'recon' ? { limit: CAP } : {})
      if (tab === 'recon') delete answer.counts // static.js counts what it shows
      if (tab === 'home') answer.todo = answer.todo.filter((x: any) => x.tab !== 'pos') // connecting a POS is not part of the picture
      write(`${tab}.${key}`, answer)
    }
    const { owed, wrong, paid } = view(scope, 'money', { limit: 100 }); write('money.' + key, { owed, wrong, paid }) // sums over all time, as the tool shows them
  }
  write('moves', every('moves', 0, now + DAY).map(m => ({ at: m.at, kind: m.kind, code: m.code, name: m.name, quantity: m.quantity, warehouse: m.warehouse, team: m.team })))

  // ---- orders: the 30 days, and the older ones still on the road or still owed, so shipping and money show what the tool shows
  const seen = new Set<string>(), orders: any[] = []
  for (const x of [...every('orders', since, now + DAY), ...every('ship', 0, since), ...every('money', 0, since)]) { const id = x.pos + '|' + x.id; if (!seen.has(id)) { seen.add(id); orders.push(x) } }
  const book = () => { const at = new Map<string, number>(), list: string[] = []; return { list, of: (s: string) => at.get(s) ?? (at.set(s, list.push(s) - 1), list.length - 1) } }
  for (const t of teams) {
    const ship = book(), recon = book(), carrier = book(), currency = book(), goods = book()
    const rows = orders.filter(x => key_of.get(x.pos) === t.key).map(x => [String(x.id), x.at, x.updated, x.status, ship.of(x.ship ?? ''), recon.of(x.recon ?? ''), x.cod ?? 0, x.recon_cod ?? 0, carrier.of(x.carrier ?? ''),
      o.tracking || !x.tracking ? x.tracking ?? '' : '…' + String(x.tracking).slice(-4), currency.of(x.currency ?? ''), (x.items ?? []).flatMap((i: any) => [goods.of(String(i.name ?? '')), i.quantity])])
    write('orders.' + t.key, { team: t.name, ship: ship.list, recon: recon.list, carrier: carrier.list, currency: currency.list, goods: goods.list, rows })
  }
  write('meta', { at: now, read_at: view(null, 'news').read_at, since, teams })
  tool.close(); rmSync(temp, { recursive: true, force: true })

  // ---- the page: the same files the tool serves, with static.js in front of app.js
  writeFileSync(join(out, 'index.html'), readFileSync(join(src, 'app.html'), 'utf8').replace('<script src="app.js"></script>', '<script src="static.js"></script><script src="app.js"></script><script src="copilot.js"></script>'))
  for (const f of ['app.css', 'app.js', 'static.js', 'copilot.js', 'logo.png', 'cube.svg', 'cube-erp.svg']) copyFileSync(join(src, f), join(out, f))
  for (const f of readdirSync(join(src, 'fonts'))) copyFileSync(join(src, 'fonts', f), join(out, 'fonts', f))

  // ---- nothing about a customer may be in what was written: the views were asked as a person who may not see customers
  const named = orders.filter(x => x.name || x.phone || x.address).length
  const leaked = readdirSync(join(out, 'data')).filter(f => /"(phone|address|contact|words)":/.test(readFileSync(join(out, 'data', f), 'utf8')))
  if (named) leaked.push(`${named} đơn còn tên khách`)
  const biggest = readdirSync(join(out, 'data')).map(f => [f, statSync(join(out, 'data', f)).size] as const).sort((a, b) => b[1] - a[1])[0]
  return { orders: orders.length, teams, bytes, biggest, leaked }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const home = resolve(src, '..'), arg = (name: string, otherwise: string) => { const n = process.argv.indexOf('--' + name); return n < 0 ? otherwise : process.argv[n + 1] }
  const out = resolve(home, arg('out', 'dist'))
  const got = await shoot(join(resolve(home, arg('data', '../stock-tool/data/trial')), 'stock.sqlite3'), out, { now: Date.now(), tracking: process.argv.includes('--tracking') })
  console.log(`Chụp xong: ${got.orders} đơn, ${got.teams.length} Team, ${(got.bytes / 1e6).toFixed(1)} MB số. Tệp lớn nhất: ${got.biggest[0]} ${(got.biggest[1] / 1e6).toFixed(1)} MB. Thư mục: ${out}`)
  if (got.leaked.length) { console.error('DỪNG: có trường của khách trong ' + got.leaked.join(', ')); process.exit(1) }
  if (got.biggest[1] > 24e6) { console.error('DỪNG: tệp vượt 24 MB, Cloudflare không nhận.'); process.exit(1) }
}
