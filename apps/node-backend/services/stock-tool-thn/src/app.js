const $ = s => document.querySelector(s)
if (self !== top) document.documentElement.classList.add('framed')
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
const plain = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase()
const two = n => String(n).padStart(2, '0'), time = t => { const d = new Date(t); return `${two(d.getDate())}/${two(d.getMonth() + 1)} ${two(d.getHours())}:${two(d.getMinutes())}` }
const ORDER = { 0: 'Mới', 17: 'Chờ xác nhận', 11: 'Chờ hàng', 12: 'Chờ in', 13: 'Đã in', 20: 'Đã mua', 1: 'Đã xác nhận', 8: 'Đang đóng hàng', 9: 'Chờ lấy hàng', 2: 'Đã gửi', 3: 'Đã nhận', 16: 'Đã thu tiền', 4: 'Đang hoàn', 15: 'Hoàn một phần', 5: 'Đã hoàn', 6: 'Đã hủy', 7: 'Đã xóa' }
const MOVE = { in: ['Nhập', 'in', '+'], out: ['Xuất khác', 'out', '−'], sold: ['Xuất bán', 'out', '−'], back: ['Hoàn về', 'in', '+'], other: ['Khác', 'soft', ''] }
const TROUBLE = {  auth_required: 'Khóa hết hiệu lực', page_limit: 'Quá nhiều dữ liệu' }
const SHIP = { waiting: 'Chờ gửi', request_received: 'Đã nhận yêu cầu', processing_picked_up: 'Đang lấy hàng', picking_up: 'Đang lấy hàng', delay_pickup: 'Lấy hàng trễ', picked_up: 'Đã lấy hàng', waiting_on_the_way: 'Chờ chuyển', on_the_way: 'Đang chuyển', contact_delivery_company: 'Cần gọi hãng', out_for_delivery: 'Đang giao', delay_delivery: 'Giao trễ', inform_recipient: 'Đã báo khách', undeliverable: 'Giao không được', waiting_for_return: 'Chờ hoàn', delivered: 'Đã giao', delivered_cod: 'Đã giao', returning: 'Đang hoàn', returned: 'Đã hoàn', returned_cod: 'Đã hoàn', canceled: 'Đã hủy' }
let data, tab = 'home', chip = '', limit = 100, shown = '', editing = null, loading = 0

const num = n => Number(n).toLocaleString('vi-VN', { maximumFractionDigits: 2 })
const cash = (n, cur) => `${num(n)}${cur === 'VND' || !cur ? ' đ' : ' ' + esc(cur)}`
const day = t => two(new Date(t).getDate()) + '/' + two(new Date(t).getMonth() + 1)
const days = r => r.status === 'out' ? '<span class="out">Hết hàng</span>' : r.days === null ? '<span class="soft">Chưa rõ</span>' : `<span class="${r.status === 'low' ? 'low' : ''}">${r.days > 365 ? 'Trên 1 năm' : r.days + ' ngày'}</span>`
const team_cell = t => many() ? `<td class="soft team">${esc([].concat(t).join(', '))}</td>` : ''
const many = () => data.me.teams.length > 1 && !$('#team').value
const team_head = () => many() ? ['Team'] : []
const goods = o => o.items.map(i => `${esc(i.name)} × ${i.quantity}`).join(', ')
const who = o => data.me.contacts ? `<td>${esc(o.name) || '<span class="soft">Chưa có tên</span>'}<small>${esc(o.phone)}</small></td>` : ''
const who_head = () => data.me.contacts ? ['Khách'] : []
const icon = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`
const path = d => icon(`<path d="${d}"/>`)
const pill = (text, kind = '') => `<span class="pill ${kind}">${text}</span>`
const STATE = { 2: 'go', 3: 'ok', 16: 'ok', 4: 'warn', 15: 'warn', 5: 'warn', 17: 'go', 0: 'go' }
const state = o => pill(ORDER[o.status] ?? 'Khác', STATE[o.status])
const gap = o => o.recon === 'mismatch' ? pill(`Lệch ${o.recon_cod > o.cod ? '+' : '−'}${cash(Math.abs(o.recon_cod - o.cod), o.currency)}`, 'bad') : pill('Chưa thu', 'warn')
const off = c => c.off === 0 ? pill('Khớp', 'ok') : pill(`${c.off > 0 ? 'Thừa' : 'Thiếu'} ${num(Math.abs(c.off))}`, 'bad')
const pen = i => `<button class="link" data-edit="${i}">Sửa</button>`
const leads = () => data.me.manages.length > 0
const stock_bar = r => r.days === null && r.status !== 'out' ? '' : `<svg class="bar" viewBox="0 0 64 6" aria-hidden="true"><rect class="rail" width="64" height="6" rx="3"/><rect class="fill ${r.status}" width="${r.status === 'out' ? 0 : Math.max(3, Math.min(64, r.days / 30 * 64))}" height="6" rx="3"/></svg>`

// The menu: [group on the bar, [screen, name]]. The screens of the group you are in are the heading of the page.
const MENU = [
  ['', [['home', 'Tổng quan']]],
  ['Bán hàng', [['orders', 'Đơn hàng'], ['ship', 'Vận chuyển'], ['money', 'Đối soát tiền'], ['customers', 'Khách hàng']]],
  ['Kho', [['stock', 'Tồn kho'], ['moves', 'Xuất nhập'], ['recon', 'Đối soát hàng'], ['goods', 'Kiểm kho'], ['places', 'Danh sách kho']]],
  ['Quản lý', [['pos', 'Kết nối POS'], ['news', 'Tin báo'], ['log', 'Nhật ký'], ['gone', 'Đã xóa']]],
]
const menu = () => MENU.map(([g, t]) => [g, t.filter(([k]) => k === 'customers' ? data.me.contacts : !['pos', 'gone', 'log'].includes(k) || leads())]).filter(([, t]) => t.length)
const last = {} // the screen each group was left on
const title_of = k => MENU.flatMap(([, t]) => t).find(t => t[0] === k)[1]
const CHIPS = {
  orders: [['', 'Tất cả'], ['new', 'Mới'], ['wait', 'Chờ gửi'], ['go', 'Đang giao'], ['done', 'Đã nhận'], ['back', 'Hoàn'], ['dead', 'Đã hủy']],
  ship: [['', 'Tất cả'], ['stuck', 'Có vấn đề'], ['wait', 'Chờ lấy'], ['go', 'Đang giao'], ['back', 'Đang hoàn']],
  money: [['', 'Cần đối soát'], ['owed', 'Chưa thu'], ['wrong', 'Lệch tiền']],
  moves: [['', 'Tất cả'], ['in', 'Nhập'], ['back', 'Hoàn về'], ['sold', 'Xuất bán'], ['out', 'Xuất khác']],
  stock: [['', 'Tất cả'], ['out', 'Hết hàng'], ['low', 'Sắp hết'], ['ok', 'Đủ hàng']],
  recon: [['', 'Tất cả lệch'], ['nosold', 'Gửi chưa xuất'], ['amount', 'Xuất lệch số'], ['noback', 'Hoàn chưa nhập'], ['count', 'Đếm lệch'], ['below', 'Tồn âm']],
}
// a screen: column heads, one row's cells
const TABS = {
  orders: [() => ['Giờ', 'Đơn', ...who_head(), ...team_head(), 'Hàng', 'r:Tiền thu', 'Trạng thái'], o => `<td class="soft nowrap code">${time(o.at)}</td><td class="code">${esc(o.id)}</td>${who(o)}${team_cell(o.team)}<td>${goods(o)}${o.note ? `<small>${esc(o.note)}</small>` : ''}</td><td class="r">${cash(o.cod, o.currency)}</td><td class="nowrap">${state(o)}</td>`],
  ship: [() => ['Đơn', ...who_head(), ...team_head(), 'Hãng', 'Mã vận đơn', 'Giao hàng', 'Cập nhật'], o => `<td class="code">${esc(o.id)}</td>${who(o)}${team_cell(o.team)}<td>${esc(o.carrier) || '<span class="soft">Chưa có</span>'}</td><td class="code">${esc(o.tracking) || '<span class="soft">Chưa có</span>'}</td><td class="nowrap">${o.stuck ? pill(SHIP[o.ship], 'bad') : SHIP[o.ship] ? pill(SHIP[o.ship], o.status === 2 ? 'go' : o.status === 4 ? 'warn' : '') : state(o)}</td><td class="soft nowrap code">${time(o.updated)}</td>`],
  money: [() => ['Đơn', ...who_head(), ...team_head(), 'Hãng', 'r:POS ghi', 'r:Hãng trả', 'Kết quả'], o => `<td class="code">${esc(o.id)}</td>${who(o)}${team_cell(o.team)}<td>${esc(o.carrier)}</td><td class="r">${cash(o.cod, o.currency)}</td><td class="r">${o.recon === 'mismatch' ? cash(o.recon_cod, o.currency) : ''}</td><td class="nowrap">${gap(o)}</td>`],
  goods: [() => ['Hàng', 'Kho', ...team_head(), 'r:POS ghi', 'r:Đếm thật', 'Kết quả'], r => `<td><b>${esc(r.product)}</b></td><td class="soft">${esc(r.warehouse)}</td>${team_cell(r.teams)}<td class="r big">${r.real === null ? '' : num(r.real)}</td><td class="r">${leads() ? `<input inputmode="numeric" data-count="${esc(r.key)}" value="${r.count ? r.count.counted : ''}" aria-label="Số đếm thật của ${esc(r.product)}">` : r.count ? num(r.count.counted) : ''}</td><td>${r.count ? `${off(r.count)} <small>${time(r.count.at)}</small>` : '<span class="soft">Chưa đếm</span>'}</td>`],
  customers: [() => ['Khách', 'Địa chỉ', ...team_head(), 'r:Số đơn', 'r:Đã nhận', 'r:Hoàn', 'Mua gần nhất'], c => `<td><b>${esc(c.name) || 'Chưa có tên'}</b><small>${esc(c.phone)}${c.note ? '. ' + esc(c.note) : ''}</small></td><td class="soft">${esc(c.address)}</td>${team_cell(c.team)}<td class="r">${c.orders}</td><td class="r">${c.got}</td><td class="r ${c.back ? 'out' : ''}">${c.back}</td><td class="soft nowrap code">${time(c.last)}</td>`],
  stock: [() => ['Hàng', 'Kho', ...team_head(), 'r:Còn', 'r:Đủ bán', ...(leads() ? [''] : [])], (r, i) => `<td><b>${esc(r.product)}</b>${r.like ? ` <button class="link" data-a="${esc(r.key)}" data-b="${esc(r.like.key)}">Gộp với ${esc(r.like.name)}</button>` : ''}</td><td class="soft">${esc(r.warehouse)}</td>${team_cell(r.teams)}<td class="r big">${num(r.left)}</td><td class="r">${days(r)}${stock_bar(r)}${r.stale ? ' <span class="soft">(số cũ)</span>' : ''}</td>${leads() ? `<td class="r">${r.can ? pen(i) : ''}</td>` : ''}`],
  moves: [() => ['Giờ', 'Loại', 'Hàng', 'Kho', ...team_head(), 'r:Số lượng', ...(leads() ? [''] : [])], (m, i) => `<td class="soft nowrap code">${time(m.at)}</td><td>${pill(MOVE[m.kind][0], { in: 'ok', out: 'bad', sold: 'go', back: 'warn' }[m.kind])}</td><td>${esc(m.name)}</td><td class="soft">${esc(m.warehouse)}</td>${team_cell(m.team)}<td class="r">${MOVE[m.kind][2]}${num(m.quantity)}</td>${leads() ? `<td class="r">${m.slip && m.can ? pen(i) : ''}</td>` : ''}`],
  recon: [() => ['Loại', 'Đơn', 'Hàng', 'Kho', ...team_head(), 'r:Sổ ghi', 'r:Thực tế', 'r:Lệch', 'Giờ'], g => `<td class="nowrap">${pill(GAP[g.kind][0], GAP[g.kind][1])}</td><td class="code">${esc(g.id)}</td><td>${esc(g.name)}${g.status === null ? '' : `<small>${ORDER[g.status] ?? 'Khác'}</small>`}</td><td class="soft">${esc(g.warehouse)}</td>${team_cell(g.team)}<td class="r">${g.want === null ? '' : num(g.want)}</td><td class="r">${num(g.have)}</td><td class="r big out">${signed(g.have - (g.want ?? 0))}</td><td class="soft nowrap code">${g.at ? time(g.at) : ''}</td>`],
  places: [() => ['Kho', ...team_head(), 'r:Số món', ...(leads() ? [''] : [])], (p, i) => `<td><b>${esc(p.name)}</b></td>${team_cell(p.teams)}<td class="r">${p.goods}</td>${leads() ? `<td class="r">${p.can ? pen(i) : ''}</td>` : ''}`],
  gone: [() => ['Đã xóa', 'Loại', ''], (x, i) => `<td><b>${esc(x.name)}</b></td><td class="soft">${x.kind}</td><td class="r">${x.can ? `<button data-back="${i}">Khôi phục</button>${x.own ? ` <button data-drop="${i}">Xóa hẳn</button>` : ''}` : ''}</td>`],
  log: [() => ['Giờ', 'Người', 'Việc'], x => `<td class="soft nowrap code">${time(x.at)}</td><td class="nowrap">${esc(x.who)}</td><td>${esc(x.text)}</td>`],
  news: [() => ['Giờ', 'Tin'], m => { const [head, ...rest] = m.text.split('\n'); return `<td class="soft nowrap code">${time(m.at)}</td><td><b class="${m.kind === 'down' ? 'out' : m.kind}">${esc(head)}</b> ${esc(rest.join(' '))}</td>` }],
  pos: [() => ['Shop', 'Team', 'Trạng thái', ''], (p, i) => `<td><b>${esc(p.shop_name)}</b></td><td class="soft">${esc(p.team)}</td><td>${p.error && p.error !== 'rate_limited' ? `<span class="out">${TROUBLE[p.error] ?? 'Chưa đọc được'}</span>` : p.error && p.ok_at ? pill('Đã nối, đang đọc tiếp', 'go') : p.behind ? pill('Đang đọc đơn cũ', 'go') : p.ok_at ? pill('Đã nối', 'ok') : pill('Đang đọc', 'go')}</td><td class="r nowrap"><button data-edit="${i}">Sửa</button> <button data-key="${p.id}">Đổi khóa</button> <button data-remove="${p.id}">Gỡ</button></td>`],
}
const EMPTY = { recon: 'Hàng khớp hết.', stock: 'Chưa có hàng.', goods: 'Chưa có hàng.', orders: 'Chưa có đơn.', ship: 'Không có đơn nào đang giao.', money: 'Không còn đơn nào cần đối soát.', customers: 'Chưa có khách.', moves: 'Chưa có xuất nhập.', news: 'Chưa có tin.', places: 'Chưa có kho.', gone: 'Chưa xóa gì.', log: 'Chưa ai sửa gì.', pos: 'Chưa nối POS nào.' }
const FIND = { recon: 'Mã đơn, tên hàng', orders: 'Mã đơn, tên, số điện thoại', ship: 'Mã vận đơn, tên, hãng', money: 'Mã đơn, tên, hãng', customers: 'Tên, số điện thoại', stock: 'Tên hàng', goods: 'Tên hàng' }
const FIND_PLAIN = { orders: 'Mã đơn, tên hàng', ship: 'Mã vận đơn, hãng, tên hàng', money: 'Mã đơn, hãng, tên hàng' } // for a person who may not see customers
// the goods check: a kind of gap, and the four things it holds against each other
const GAP = { nosold: ['Gửi chưa xuất', 'bad'], amount: ['Xuất lệch số', 'bad'], noback: ['Hoàn chưa nhập', 'warn'], count: ['Đếm lệch', 'bad'], below: ['Tồn âm', 'bad'] }
const CHECKS = [['sold', 'Xuất bán ↔ đơn'], ['back', 'Hoàn ↔ nhập lại'], ['count', 'Đếm thật ↔ POS'], ['below', 'Tồn không âm']]
const signed = n => (n > 0 ? '+' : n < 0 ? '−' : '') + num(Math.abs(n))
const checks = () => `<div class="checks">${CHECKS.map(([k, name]) => { const s = data.sums?.[k] ?? { ok: 0, bad: 0 }; return `<div class="${s.bad ? 'bad' : s.ok ? 'ok' : 'idle'}"><span>${name}</span><b>${num(s.ok)}</b><small>khớp</small><i>${s.bad ? num(s.bad) + ' lệch' : s.ok ? 'Khớp hết' : 'Chưa có'}</i></div>` }).join('')}</div>`
const OPEN = ['orders', 'ship', 'money', 'customers'] // screens whose rows open

const sums = list => (list.length ? list : [{ sum: 0, currency: '' }]).map(m => `<b>${cash(m.sum, m.currency)}</b>`).join('')
function chart(list) {
  const top = Math.max(1, ...list.map(d => d.n)), W = 84
  return `<svg class="chart" viewBox="0 0 ${W * 7} 190" role="img" aria-label="Đơn mỗi ngày: ${list.map(d => `${day(d.at)} ${d.n} đơn`).join(', ')}">` + list.map((d, i) => { const h = Math.max(2, Math.round(d.n / top * 130)); return `<rect class="${i === 6 ? 'now' : ''}" x="${i * W + 22}" y="${160 - h}" width="${W - 44}" height="${h}" rx="3"/><text class="n" x="${i * W + W / 2}" y="${152 - h}">${num(d.n)}</text><text x="${i * W + W / 2}" y="181">${i === 6 ? 'Hôm nay' : day(d.at)}</text>` }).join('') + '</svg>'
}
const ALERT = 'M12 3l10 18H2zM12 10v5M12 18v.01', NEXT = 'M9 5l7 7-7 7'
const todo = list => list.map(x => `<button class="do ${x.bad ? 'bad' : ''}" data-tab="${x.tab}" data-chip="${{ ship: 'stuck', money: 'wrong' }[x.tab] ?? ''}">${path(ALERT)}<span>${esc(x.text)}</span><span class="go">${path(NEXT)}</span></button>`).join('')
function home() {
  const todos = data.todo.filter(x => x.tab !== 'stock'), FLOW = CHIPS.orders.slice(1)
  return `<section class="flow"><h2>Đơn hàng 30 ngày<span>Hôm nay <b>${num(data.today)}</b> đơn</span></h2><div id="flow">${FLOW.map(([k, name]) => `<button class="${k}" data-tab="orders" data-chip="${k}"><b>${num(data.flow[k])}</b><span>${name}</span></button>`).join('')}</div></section>
<div class="grid"><div class="stack">
<section class="panel"><h2>Hàng cần nhập<span>${data.short ? num(data.short) + ' món' : ''}</span></h2>${data.low.length ? `<table><thead><tr><th>Hàng</th><th>Kho</th><th class="r">Còn</th><th class="r">Đủ bán</th></tr></thead><tbody>${data.low.map(r => `<tr><td><b>${esc(r.product)}</b>${many() ? `<small>${esc(r.teams.join(', '))}</small>` : ''}</td><td class="soft">${esc(r.warehouse)}</td><td class="r big">${num(r.left)}</td><td class="r">${days(r)}${stock_bar(r)}</td></tr>`).join('')}</tbody></table>${data.short > data.low.length ? `<button class="do" data-tab="stock" data-chip="low"><span>Xem cả ${num(data.short)} món</span><span class="go">${path(NEXT)}</span></button>` : ''}` : '<p class="calm">Không món nào sắp hết.</p>'}</section>
<section class="open"><h2>Đơn 7 ngày</h2>${chart(data.days)}</section></div><div class="stack">
<section class="open"><h2>Cần xử lý<span>${todos.length ? num(todos.length) + ' việc' : ''}</span></h2>${todo(todos) || '<p class="calm">Không có việc nào.</p>'}</section>
<section class="open"><h2>Tiền hàng</h2><div class="sum"><span>Đã giao, chưa thu</span><span>${sums(data.owed)}</span></div></section>
${data.teams.length > 1 ? `<section class="open"><h2>Theo Team</h2><table><thead><tr><th>Team</th><th class="r">Hôm nay</th><th class="r">Đang giao</th><th class="r">Cần nhập</th></tr></thead><tbody>${data.teams.map(t => `<tr><td><b>${esc(t.name)}</b></td><td class="r">${num(t.today)}</td><td class="r">${num(t.shipping)}</td><td class="r ${t.short ? 'low' : ''}">${num(t.short)}</td></tr>`).join('')}</tbody></table></section>` : ''}</div></div>`
}

async function call(path, body) {
  if (self.KHO_STATIC) return self.KHO_STATIC(path, body) // the still picture: static.js answers from files
  const r = await fetch(path.slice(1), body ? { method: 'POST', headers: { 'x-kho': '1' }, body: JSON.stringify(body) } : {}), answer = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(answer.detail || 'Có lỗi. Thử lại sau.'), { status: r.status, erp: answer.erp })
  return answer
}
const put = (el, html) => { if (el.shown !== html) { el.shown = html; el.innerHTML = html } } // repainting only what changed keeps focus and scroll
let quiet
function tell(text) { const t = $('#toast'); t.textContent = text; t.hidden = false; clearTimeout(quiet); quiet = setTimeout(() => { t.hidden = true }, 5000) }
function draw() {
  const { me } = data, manages = me.teams.filter(t => me.manages.includes(t.uuid))
  const groups = menu(), mine = groups.find(([, t]) => t.some(([k]) => k === tab))
  put($('#tabs'), groups.map(([g, t]) => `<button data-tab="${t.some(([k]) => k === last[g]) ? last[g] : t[0][0]}" ${g === mine[0] ? 'aria-current="page"' : ''}>${g || t[0][1]}</button>`).join(''))
  put($('#subs'), mine[1].map(([k, name]) => `<button data-tab="${k}" ${k === tab ? 'aria-current="page"' : ''}>${name}</button>`).join(''))
  const chosen = $('#team').value
  put($('#team'), '<option value="">Mọi Team</option>' + me.teams.map(t => `<option value="${t.uuid}">${esc(t.name)}</option>`).join('')); $('#team').value = chosen
  const at_team = $('#team').value, sides = side(tab) ? me.teams.filter(t => me.on.includes(t.uuid) || t.uuid === at_team) : []
  put($('#teams'), sides.length < 2 ? '' : (side(tab) === 'sales' ? [...sides, EVERY] : [EVERY, ...sides]).map(t => `<button data-team="${t.uuid}" aria-pressed="${t.uuid === at_team}">${esc(t.name)}</button>`).join(''))
  put($('#name'), `<b>${esc(me.name)}</b><small>${me.all ? 'Mọi Team' : esc(me.teams.map(t => t.name).join(', '))}</small>`)
  const words = me.name.trim().split(/\s+/); $('.av').textContent = ((words[0]?.[0] ?? '') + (words.length > 1 ? words.at(-1)[0] : '')).toUpperCase()
  $('#who').hidden = !me.name; $('#me').disabled = me.as === undefined || !roles.length; if ($('#me').disabled) shut_roles()
  put($('#roles'), roles.map((t, n) => `<button role="menuitemradio" aria-checked="${n === me.as}" data-as="${n}">${esc(t)}${n === me.as ? path('M5 12l5 5 9-10') : ''}</button>`).join(''))
  put($('#pos').team, manages.map(t => `<option value="${t.uuid}">${esc(t.name)}</option>`).join('')); $('#pos').team.hidden = manages.length < 2 || !!editing
  $('#title').textContent = title_of(tab)
  put($('#span'), SPANS.filter(([v]) => !(data.shot && tab === 'orders' && ['month', 'last', ''].includes(v))).map(([v, t]) => `<option value="${v}">${t}</option>`).join('')); $('#dates').hidden = !TIMED.includes(tab); $('#span').value = span(); $('#day_from').hidden = $('#day_to').hidden = span() !== 'own'
  $('#findbox').hidden = !FIND[tab]; $('#find').placeholder = (me.contacts ? FIND : { ...FIND, ...FIND_PLAIN })[tab] ?? ''
  const add = { pos: 'Thêm POS', stock: 'Thêm hàng', moves: 'Thêm phiếu', places: 'Thêm kho' }[tab]; $('#add').textContent = add ?? ''; $('#add').hidden = !add || !leads() || !$('#pos').hidden; if (tab !== 'pos') close_form()
  put($('#when'), data.shot ? `Số chụp ${time(data.shot)} · đơn từ ${day(data.since)}` : '<i></i>' + (data.read_at ? 'Cập nhật ' + time(data.read_at) : 'Đang đọc POS')); $('#when').className = data.shot ? 'still' : data.read_at ? '' : 'busy'
  if (shown !== screen()) { // still on their way: never another screen's rows under this title
    if (!CHIPS[tab] || JSON.parse(shown || '[]')[0] !== tab) put($('#chips'), '')
    else for (const b of $('#chips').children) b.setAttribute('aria-pressed', b.dataset.chip === chip)
    $('#chips').shown = undefined
    put($('#top'), tab === 'home' ? '<p class="none wait">Đang tải…</p>' : ''); $('.box').hidden = tab === 'home'; $('#more').hidden = true
    put($('#head'), ''); put($('#rows'), '<tr><td class="none wait">Đang tải…</td></tr>')
    return
  }
  const counts = tab === 'stock' ? Object.fromEntries(['out', 'low', 'ok'].map(k => [k, data.list.filter(r => r.status === k).length]).concat([['all', data.list.length]])) : data.counts ?? {}
  put($('#chips'), (CHIPS[tab] ?? []).map(([k, name]) => `<button data-chip="${k}" aria-pressed="${k === chip}"><b>${num(counts[k || 'all'] ?? 0)}</b><span>${name}</span></button>`).join(''))
  put($('#top'), tab === 'home' ? home() : tab === 'recon' ? checks() : '')
  $('.box').hidden = tab === 'home'
  if (tab === 'home') return
  const [heads, row] = TABS[tab]
  put($('#head'), '<tr>' + heads().map(h => h === 'Team' ? '<th class="team">Team</th>' : h.startsWith('r:') ? `<th class="r">${h.slice(2)}</th>` : `<th>${h}</th>`).join('') + '</tr>')
  if (document.activeElement?.dataset?.count) return // somebody is typing a count
  put($('#rows'), data.list.map((x, i) => tab === 'stock' && chip && x.status !== chip ? '' : `<tr ${OPEN.includes(tab) ? `data-open="${i}" tabindex="0"` : ''}>${row(x, i)}</tr>`).join('') || `<tr><td class="none" colspan="9">${(chip || $('#find').value.trim()) && FIND[tab] ? 'Không tìm thấy.' : EMPTY[tab]}</td></tr>`)
  const rest = data.counts ? (counts[chip || 'all'] ?? 0) - data.list.length : 0
  $('#more').hidden = rest <= 0; $('#more').textContent = `Xem thêm (còn ${num(rest)})`
}
// The days a list shows, kept for each screen: orders and customers open on 30 days, as the overview counts them.
const SPANS = [['today', 'Hôm nay'], ['yesterday', 'Hôm qua'], ['7', '7 ngày'], ['30', '30 ngày'], ['month', 'Tháng này'], ['last', 'Tháng trước'], ['', 'Mọi lúc'], ['own', 'Chọn ngày…']]
const TIMED = ['orders', 'ship', 'money', 'customers', 'moves']
let spans = {}
const span = () => !TIMED.includes(tab) ? '' : spans[tab] ?? (['orders', 'customers'].includes(tab) ? '30' : '')
function range() {
  const now = new Date(), on = n => new Date(now.getFullYear(), now.getMonth(), now.getDate() + n).getTime(), month = n => new Date(now.getFullYear(), now.getMonth() + n, 1).getTime(), s = span()
  if (s === 'own') {
    const at = (id, n) => { const [y, m, d] = $(id).value.split('-').map(Number); return y ? new Date(y, m - 1, d + n).getTime() : 0 }, [a, b] = [$('#day_from').value, $('#day_to').value]
    return a && b && a > b ? [at('#day_to', 0), at('#day_from', 1)] : [at('#day_from', 0), at('#day_to', 1)]
  }
  return { today: [on(0), 0], yesterday: [on(-1), on(0)], 7: [on(-6), 0], 30: [on(-29), 0], month: [month(0), 0], last: [month(-1), month(0)] }[s] ?? [0, 0]
}
const view = (what, find) => call('/api/view', { tab: what, team: $('#team').value, find, state: chip, limit, from: range()[0], to: range()[1] })
// What each screen last showed: going back to one shows it at once while the new numbers come.
const screen = () => JSON.stringify([tab, $('#team').value, tab === 'stock' ? '' : chip, span(), range()]), seen = new Map()
let waiting = 0
// Each side of the menu keeps its own Team: selling opens on one Team (there are tens of thousands of orders), the
// overview and the warehouse on all of them, the rest is never cut by Team.
const EVERY = { uuid: '', name: 'Mọi Team' }, side = t => ['orders', 'ship', 'money', 'customers'].includes(t) ? 'sales' : ['home', 'stock', 'moves', 'recon', 'goods', 'places'].includes(t) ? 'view' : ''
let picked = {}
function recall() { const old = !$('#find').value && seen.get(screen()); if (old) { data = { ...old, me: data.me }; shown = screen() } }
async function load() {
  const turn = ++loading, asked = tab, at = screen(), plain = !$('#find').value.trim()
  waiting++
  try {
    const got = await view(asked, FIND[asked] ? $('#find').value.trim() : '')
    if (turn !== loading) return // a newer answer is on its way
    data = got; shown = at; if (plain) seen.set(at, got); $('#gate').hidden = true; $('#app').hidden = false; draw()
  } catch (e) {
    if (turn !== loading) return
    if (e.status === 401) { forget(); gate(e) } // the next person must not find anything of this one
    else if (e.status === 403 && (tab !== 'home' || $('#team').value)) { tab = 'home'; picked = {}; $('#team').value = ''; load() }
    else if (data) tell(e.message)
    else gate(e)
  } finally { waiting-- }
}
function forget() { data = undefined; seen.clear(); picked = {}; spans = {}; tab = 'home'; shown = ''; chip = ''; limit = 100; $('#team').value = ''; $('#find').value = ''; for (const id of ['#rows', '#top', '#detail div']) put($(id), ''); if ($('#detail').open) $('#detail').close() }
function gate(e) { $('#app').hidden = true; $('#gate').hidden = false; $('#gate .error').textContent = e.message; if (e.erp) $('#erp').href = e.erp }
function go(to, with_chip = '', team) { if (team !== undefined) picked[side(to)] = team; tab = to; if (data) $('#team').value = picked[side(to)] ?? (side(to) === 'sales' && data.me.on.length > 1 ? data.me.teams.find(t => data.me.on.includes(t.uuid)).uuid : ''); chip = with_chip; limit = 100; $('#find').value = ''; last[MENU.find(([, t]) => t.some(([k]) => k === to))[0]] = to; const m = $('main'); m.scrollTop = 0; m.classList.remove('enter'); void m.offsetWidth; m.classList.add('enter'); if (data) { recall(); draw() } load() }
async function open_row(x) {
  const line = (name, value) => value ? `<dt>${name}</dt><dd>${value}</dd>` : ''
  const sec = (name, body) => body ? `<section class="sec"><h2>${name}</h2>${body}</section>` : '', dl = rows => rows ? `<dl>${rows}</dl>` : ''
  const head = (name, more = '') => `<div class="dtop"><h2>${name}</h2>${more}<button class="quiet" data-close aria-label="Đóng">${path('M5 5l14 14M19 5L5 19')}</button></div>`
  const pencil = x.can ? `<section class="sec"><button data-note>${tab === 'customers' ? 'Sửa khách' : 'Ghi chú đơn'}</button></section>` : ''
  let html
  if (tab === 'customers') {
    const { list } = await view('customer', x.phone)
    html = head(esc(x.name) || 'Khách chưa có tên') + sec('Liên hệ', dl(line('Điện thoại', esc(x.phone)) + line('Địa chỉ', esc(x.address)) + line('Ghi chú', esc(x.note)))) + pencil + sec(`${list.length} đơn đã đặt`, `<table><thead><tr><th>Ngày</th><th>Hàng</th><th class="r">Tiền</th><th></th></tr></thead><tbody>${list.map(o => `<tr><td class="soft">${day(o.at)}</td><td>${goods(o)}</td><td class="r">${cash(o.cod, o.currency)}</td><td>${state(o)}</td></tr>`).join('')}</tbody></table>`)
  } else html = head(`Đơn ${esc(x.id)}`, state(x)) + sec('Hàng', `<table><tbody>${x.items.map(i => `<tr><td>${esc(i.name)}</td><td class="r">× ${num(i.quantity)}</td></tr>`).join('')}</tbody></table>`) + sec('Khách', dl(line('Tên', esc(x.name)) + line('Điện thoại', esc(x.phone)) + line('Địa chỉ', esc(x.address)))) + sec('Giao hàng', dl(line('Hãng', esc(x.carrier)) + line('Mã vận đơn', esc(x.tracking)) + line('Tình trạng', SHIP[x.ship] ?? '') + line('Đặt lúc', time(x.at)) + line('Cập nhật', time(x.updated)))) + sec('Tiền', dl(line('Cần thu', cash(x.cod, x.currency)) + line('Hãng trả', x.recon === 'mismatch' || x.recon === 'paid' ? cash(x.recon_cod, x.currency) : '') + line('Đối soát', { paid: pill('Đã thu', 'ok'), mismatch: gap(x), shipping_fee_paid: 'Đã tính phí, chưa trả tiền' }[x.recon] ?? ''))) + sec('Ghi chú', x.note ? `<p>${esc(x.note)}</p>` : '') + pencil
  put($('#detail div'), html); $('#detail').opened = x; if (!$('#detail').open) $('#detail').showModal()
}
function close_form() { const f = $('#pos'); if (f.hidden) return; f.hidden = true; editing = null; f.reset(); f.shop.hidden = true; f.querySelector('.error').textContent = '' }
function open_form(id) { close_form(); editing = id; const f = $('#pos'); f.hidden = false; f.querySelector('.main').textContent = id ? 'Lưu khóa' : 'Tìm shop'; f.key.focus(); draw() }
function sure(text, yes) { const d = $('#ask'); d.querySelector('p').textContent = text; d.querySelector('.danger').textContent = yes; d.returnValue = ''; d.showModal(); return new Promise(done => d.addEventListener('close', () => done(d.returnValue === 'yes'), { once: true })) }

let typing; $('#find').addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(load, 250) })

// ---- add, edit, delete: one small form for everything
let saving = null
/** fields: [name, label, value, kind, choices]; send(values) saves; drop: [button, sure text, what to send] */
function edit(title, fields, send, drop) {
  const d = $('#edit'), f = d.querySelector('form')
  f.querySelector('h2').textContent = title; f.querySelector('.error').textContent = ''
  f.querySelector('div').innerHTML = fields.map(([name, label, value, kind, choices]) => `<label>${label}${kind === 'pick' ? `<select name="${name}">${choices.map(([v, t]) => `<option value="${esc(v)}" ${v === value ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>` : `<input name="${name}" value="${esc(value)}" ${kind === 'number' ? 'inputmode="decimal"' : ''} autocomplete="off">`}</label>`).join('')
  const x = f.querySelector('.danger'); x.hidden = !drop; x.textContent = drop?.[0] ?? ''
  saving = { fields, send, drop }; d.showModal(); f.querySelector('input,select')?.focus()
}
async function keep_edit(body) {
  const d = $('#edit'), error = d.querySelector('.error'), buttons = d.querySelectorAll('button')
  for (const b of buttons) b.disabled = true
  try { await call('/api/edit', body); d.close(); if ($('#detail').open) $('#detail').close(); await load() } catch (e) { error.textContent = e.message } finally { for (const b of buttons) b.disabled = false }
}
const number = v => { const s = v.replace(/\s/g, ''); return s === '' ? null : Number(/^\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, '') : s.replace(',', '.')) } // 1.200 is one thousand two hundred here
$('#edit form').addEventListener('submit', e => {
  e.preventDefault()
  const values = {}
  for (const [name, label, , kind] of saving.fields) {
    const raw = e.target.elements[name].value
    values[name] = kind === 'number' ? number(raw) : raw.trim()
    if (Number.isNaN(values[name])) { $('#edit .error').textContent = `${label}: chỉ nhập số.`; return }
  }
  keep_edit(saving.send(values))
})
$('#shut').addEventListener('click', () => $('#edit').close())
$('#edit .danger').addEventListener('click', async () => { const [, text, body, yes = 'Xóa'] = saving.drop; if (await sure(text, yes)) keep_edit(body) })
const lead_teams = () => data.me.teams.filter(t => data.me.manages.includes(t.uuid)).map(t => [t.uuid, t.name])
const at_team = () => $('#team').value || lead_teams()[0]?.[0]
async function add() {
  if (tab === 'pos') return open_form(null)
  if (tab === 'stock') {
    const { list } = await view('places', '')
    edit('Thêm hàng', [['name', 'Tên hàng', ''], ['team', 'Team', at_team(), 'pick', lead_teams()], ['warehouse', 'Kho', list[0]?.id ?? '', 'pick', [...list.map(p => [p.id, p.name]), ['', 'Kho mới']]], ['new_warehouse', 'Tên kho mới', ''], ['quantity', 'Số lượng đang có', '0', 'number'], ['per_day', 'Bán mỗi ngày (không bắt buộc)', '', 'number']], v => ({ what: 'good_add', ...v, quantity: v.quantity ?? 0, per_day: v.per_day ?? 0 }))
    const f = $('#edit form').elements, show = () => { f.new_warehouse.parentElement.hidden = !!f.warehouse.value }; f.warehouse.addEventListener('change', show); show()
  }
  if (tab === 'places') edit('Thêm kho', [['name', 'Tên kho', ''], ['team', 'Team', at_team(), 'pick', lead_teams()]], v => ({ what: 'place_add', ...v }))
  if (tab === 'moves') {
    if (!data.goods?.length) { tell('Chưa có hàng tự thêm. Hàng của POS thì nhập xuất trên POS.'); return }
    edit('Thêm phiếu', [['kind', 'Loại', 'in', 'pick', [['in', 'Nhập'], ['out', 'Xuất']]], ['good', 'Hàng', data.goods[0].id, 'pick', data.goods.map(g => [g.id, `${g.name} (còn ${num(g.left)})`])], ['quantity', 'Số lượng', '', 'number'], ['note', 'Ghi chú', '']], v => ({ what: 'slip', ...v }))
  }
}
function edit_row(x) {
  if (tab === 'stock') edit('Sửa hàng', [['name', 'Tên hiển thị', x.product], ['days', 'Báo sắp hết khi còn dưới (ngày)', x.low ?? '', 'number'], ...(x.own ? [['per_day', 'Bán mỗi ngày', x.per_day, 'number']] : [])], v => ({ what: 'good', key: x.key, name: !x.name && v.name === x.product ? '' : v.name, days: v.days, ...(x.own ? { per_day: v.per_day ?? 0 } : {}) }), x.merged ? ['Tách gộp', `Tách ${x.product} về các tên cũ?`, { what: 'split', key: x.key }, 'Tách'] : ['Xóa', `Xóa ${x.product}? Lấy lại được ở mục Đã xóa.${x.own ? '' : ' Trên POS vẫn giữ nguyên.'}`, { what: 'good_hide', key: x.key, hidden: true }])
  if (tab === 'places') edit('Sửa kho', [['name', 'Tên kho', x.name]], v => ({ what: 'place', id: x.id, ...v }), ['Xóa', `Xóa kho ${x.name} và ${x.goods} món trong đó? Lấy lại được ở mục Đã xóa.`, { what: 'place_hide', id: x.id, hidden: true }])
  if (tab === 'moves') edit('Sửa phiếu', [['kind', 'Loại', x.kind, 'pick', [['in', 'Nhập'], ['out', 'Xuất']]], ['quantity', 'Số lượng', x.quantity, 'number'], ['note', 'Ghi chú', x.code]], v => ({ what: 'slip', id: x.slip, ...v }), ['Xóa', 'Xóa phiếu này? Không lấy lại được.', { what: 'slip_drop', id: x.slip }])
  if (tab === 'pos') edit('Sửa POS', [['name', 'Tên shop', x.shop_name], ['team', 'Team', x.team_id, 'pick', lead_teams()]], v => ({ what: 'pos', id: x.id, ...v }))
}
$('#add').addEventListener('click', () => add().catch(x => tell(x.message))); $('#cancel').addEventListener('click', () => { close_form(); draw() })
$('#pos').key.addEventListener('input', e => { e.target.form.shop.hidden = true; if (!editing) e.target.form.querySelector('.main').textContent = 'Tìm shop' })
$('#pos').addEventListener('submit', async e => {
  e.preventDefault()
  const f = e.target, error = f.querySelector('.error'), button = f.querySelector('.main')
  error.textContent = ''; button.disabled = true
  try {
    if (editing) await call('/api/pos/key', { id: editing, key: f.key.value })
    else if (f.shop.hidden) {
      const shops = await call('/api/pos/shops', { key: f.key.value })
      if (!shops.length) throw new Error('Khóa này không mở được shop nào.')
      f.shop.innerHTML = shops.map(s => `<option value="${esc(s.shop)}">${esc(s.name || s.shop)}</option>`).join(''); f.shop.hidden = false; button.textContent = 'Nối'
      return
    } else await call('/api/pos/add', { team: f.team.value, key: f.key.value, shop: f.shop.value })
    close_form(); await load()
  } catch (x) { error.textContent = x.message } finally { button.disabled = false }
})
$('#span').addEventListener('change', e => {
  spans[tab] = e.target.value; limit = 100
  if (e.target.value === 'own' && !$('#day_from').value) { const d = new Date(), two = n => String(n).padStart(2, '0'); $('#day_from').value = $('#day_to').value = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}` }
  recall(); draw(); load()
})
for (const id of ['#day_from', '#day_to']) $(id).addEventListener('change', () => { limit = 100; recall(); draw(); load() })
const open_at = e => { const n = e.target.closest?.('tr[data-open]')?.dataset.open; if (n !== undefined && shown === screen() && data?.list?.[n]) open_row(data.list[n]).catch(x => tell(x.message)) }
document.addEventListener('keydown', e => { if (e.key === 'Enter') { if (e.target.dataset?.count) e.target.blur(); else if (e.target.matches?.('tr[data-open]')) open_at(e) } })
document.addEventListener('change', async e => {
  const key = e.target.dataset?.count; if (!key) return
  const raw = e.target.value.trim(); if (!/^\d+$/.test(raw)) { $('#rows').shown = ''; return load() }
  await call('/api/count', { key, n: Number(raw) }).catch(x => tell(x.message)); load()
})
document.addEventListener('click', open_at)
$('#detail').addEventListener('click', e => { if (e.target === e.currentTarget) e.currentTarget.close() }) // beside the drawer
$('#more').addEventListener('click', () => { limit += 300; load() })
document.addEventListener('click', async e => {
  const d = e.target.closest('button')?.dataset; if (!d) return
  if (d.tab && d.chip !== undefined) spans[d.tab] = d.tab === 'orders' ? '30' : ''
  if (d.tab) return go(d.tab, d.chip, d.chip === undefined || !side(d.tab) ? undefined : $('#team').value) // a number of the overview opens the rows it counted
  if (d.team !== undefined) return go(tab, '', d.team)
  if (d.chip !== undefined) { chip = d.chip; limit = 100; recall(); draw(); if (tab !== 'stock') load(); return }
  if (d.close !== undefined) return $('#detail').close()
  if (d.as !== undefined) { shut_roles(); await call('/api/as', { n: +d.as }).catch(x => tell(x.message)); forget(); return load() } // the trial: look as another made-up person
  const fail = x => tell(x.message)
  if (d.edit) return edit_row(data.list[d.edit])
  if (d.back) { const x = data.list[d.back]; await call('/api/edit', x.place ? { what: 'place_hide', id: x.place, hidden: false } : { what: 'good_hide', key: x.key, hidden: false }).catch(fail); load() }
  if (d.drop) { const x = data.list[d.drop]; if (await sure(`Xóa hẳn ${x.name}? Mất cả phiếu nhập xuất, không lấy lại được.`, 'Xóa hẳn')) { await call('/api/edit', { what: 'good_drop', key: x.key }).catch(fail); load() } }
  if (d.note !== undefined) { const x = $('#detail').opened; if (tab === 'customers') edit('Sửa khách', [['name', 'Tên khách', x.name], ['note', 'Ghi chú', x.note]], v => ({ what: 'customer', phone: x.phone, team: x.team_id, ...v })); else edit(`Ghi chú đơn ${x.id}`, [['note', 'Ghi chú', x.note]], v => ({ what: 'order', pos: x.pos, id: x.id, ...v })) }
  if (d.key) open_form(d.key)
  if (d.remove && await sure('Gỡ POS này? Tool thôi đọc shop đó.', 'Gỡ')) { await call('/api/pos/remove', { id: d.remove }).catch(x => tell(x.message)); load() }
  if (d.a) { await call('/api/same', { a: d.a, b: d.b }).catch(x => tell(x.message)); load() }
})
// The trial on this machine has made-up people to look as; the real tool has none and the name is just a name.
let roles = []
// the mark opens the THN products
const shut_products = () => { $('#products').hidden = true; $('#brand').setAttribute('aria-expanded', 'false') }
$('#brand').addEventListener('click', () => { const open = $('#products').hidden; $('#products').hidden = !open; $('#brand').setAttribute('aria-expanded', String(open)) })
function shut_roles() { $('#roles').hidden = true; $('#me').setAttribute('aria-expanded', 'false') }
$('#me').addEventListener('click', () => { const open = $('#roles').hidden; $('#roles').hidden = !open; $('#me').setAttribute('aria-expanded', String(open)) })
document.addEventListener('pointerdown', e => { if (!$('#who').contains(e.target)) shut_roles(); if (!$('#brand').parentNode.contains(e.target)) shut_products() })
document.addEventListener('keydown', e => { if (e.key !== 'Escape') return; if (!$('#roles').hidden) { shut_roles(); $('#me').focus() } if (!$('#products').hidden) { shut_products(); $('#brand').focus() } })
call('/api/quick').then(q => { roles = q; if (data) draw() }).catch(() => {})
document.addEventListener('visibilitychange', () => { if (!document.hidden && !data && !waiting) load() }) // back from signing in to ERP in another tab
load(); if (!self.KHO_STATIC) setInterval(() => { if (data && !document.hidden && !waiting) load() }, 5000) // one that is on its way is never overtaken
