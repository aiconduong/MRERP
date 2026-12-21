// The tool without its server: a still picture. The numbers are JSON files beside the page (snapshot.ts wrote them),
// and what the server would have answered is worked out here, by the same rules as tool.ts. Nothing can be changed,
// nobody signs in, and no customer is in the files.
(() => {
  const files = new Map()
  const get = name => files.get(name) ?? files.set(name, fetch(`data/${name}.json`).then(r => { if (!r.ok) throw new Error('Chưa có số. Thử lại sau.'); return r.json() })).get(name)
  const plain = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase()
  const STUCK = ['delay_pickup', 'contact_delivery_company', 'delay_delivery', 'undeliverable', 'waiting_for_return'], DEAD = [6, 7]
  const stuck = o => STUCK.includes(o.ship), owed = o => o.status === 3 && o.recon !== 'paid' && o.recon !== 'mismatch', wrong = o => o.recon === 'mismatch', is = kind => m => m.kind === kind
  const CHIPS = {
    orders: { new: o => [0, 17].includes(o.status), wait: o => [11, 12, 13, 20, 1, 8, 9].includes(o.status), go: o => o.status === 2, done: o => [3, 16].includes(o.status), back: o => [4, 5, 15].includes(o.status), dead: o => DEAD.includes(o.status) },
    ship: { stuck, wait: o => o.status === 9, go: o => o.status === 2, back: o => o.status === 4 },
    money: { owed, wrong },
    moves: { in: is('in'), back: is('back'), sold: is('sold'), out: is('out') },
  }
  // what a list holds at all, and the order it comes in
  const KEEP = { orders: () => true, ship: o => !DEAD.includes(o.status) && ([9, 2, 4].includes(o.status) || stuck(o)), money: o => owed(o) || wrong(o), moves: () => true }
  const ORDER = { orders: (a, b) => b.at - a.at, ship: (a, b) => stuck(b) - stuck(a) || b.updated - a.updated, money: (a, b) => wrong(b) - wrong(a) || a.updated - b.updated, moves: (a, b) => b.at - a.at }

  const opened = new Map(), lists = new Map()
  const orders_of = key => opened.get(key) ?? opened.set(key, get('orders.' + key).then(f => f.rows.map(r => {
    const items = []; for (let i = 0; i < r[11].length; i += 2) items.push({ name: f.goods[r[11][i]], quantity: r[11][i + 1] })
    return { id: r[0], at: r[1], updated: r[2], status: r[3], ship: f.ship[r[4]], recon: f.recon[r[5]], cod: r[6], recon_cod: r[7], carrier: f.carrier[r[8]], tracking: r[9], currency: f.currency[r[10]], items, team: f.team, name: '', phone: '', address: '', note: '', stuck: STUCK.includes(f.ship[r[4]]) }
  }))).get(key)
  /** The rows of one screen for one Team or all of them, kept and put in order once. */
  const list_of = (tab, scope, meta) => lists.get(tab + scope) ?? lists.set(tab + scope, (async () => {
    const team = meta.teams.find(t => t.key === scope)
    const rows = tab === 'moves' ? (await get('moves')).filter(m => !team || m.team === team.name) : (await Promise.all((team ? [team] : meta.teams).map(t => orders_of(t.key)))).flat()
    return rows.filter(KEEP[tab]).sort(ORDER[tab])
  })()).get(tab + scope)
  const words = o => o.w ??= plain(`${o.id} ${o.tracking} ${o.carrier} ${o.items.map(i => i.name).join(' ')}`)

  async function view(b) {
    const meta = await get('meta'), tab = b.tab, scope = b.team ? meta.teams.find(t => t.uuid === b.team)?.key : 'all'
    if (!scope) throw Object.assign(new Error('Không có Team này.'), { status: 403 })
    const teams = meta.teams.map(t => ({ uuid: t.uuid, name: t.name }))
    const base = { me: { name: '', teams, on: teams.map(t => t.uuid), manages: [], all: true, contacts: false }, read_at: meta.read_at, shot: meta.at, since: meta.since }
    if (['home', 'places', 'news'].includes(tab)) return { ...base, ...await get(`${tab}.${scope}`) }
    const find = plain(b.find ?? '')
    if (tab === 'stock' || tab === 'goods') return { ...base, list: (await get('stock.' + scope)).list.filter(r => plain(`${r.product} ${r.warehouse} ${r.teams}`).includes(find)) }
    if (tab === 'recon') {
      const all = await get('recon.' + scope), rows = all.list.filter(g => plain(`${g.id} ${g.name} ${g.warehouse} ${g.team}`).includes(find)), KINDS = ['nosold', 'amount', 'noback', 'count', 'below']
      const counts = { all: rows.length }; for (const k of KINDS) counts[k] = rows.filter(g => g.kind === k).length
      return { ...base, sums: all.sums, counts, list: (KINDS.includes(b.state) ? rows.filter(g => g.kind === b.state) : rows).slice(0, Math.min(2000, Math.max(100, Math.trunc(b.limit || 0)))) }
    }
    if (!KEEP[tab]) throw Object.assign(new Error('Không có.'), { status: 404 })
    const from = Math.max(b.from || 0, tab === 'orders' ? meta.since : 0), to = b.to || 9e15, limit = Math.min(2000, Math.max(100, Math.trunc(b.limit || 0))) // older orders are in the files only for shipping and money
    const rows = (await list_of(tab, scope, meta)).filter(x => x.at >= from && x.at < to && (!find || tab === 'moves' || words(x).includes(find)))
    const counts = { all: rows.length }; for (const [k, keeps] of Object.entries(CHIPS[tab])) counts[k] = rows.filter(keeps).length
    const chip = Object.hasOwn(CHIPS[tab], b.state ?? '') ? CHIPS[tab][b.state] : null
    return { ...base, counts, list: (chip ? rows.filter(chip) : rows).slice(0, limit), ...(tab === 'moves' ? { goods: [] } : {}), ...(tab === 'money' ? await get('money.' + scope) : {}) }
  }
  self.KHO_STATIC = async (path, body) => {
    if (path === '/api/quick') return []
    if (path === '/api/view') return view(body ?? {})
    throw Object.assign(new Error('Đây là bản chụp, chỉ để xem.'), { status: 400 })
  }
})()
