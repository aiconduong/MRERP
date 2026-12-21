// THN Copilot in the still picture of Kho: a drawer that answers questions from the numbers the page itself shows.
// With each question it sends those numbers as text to /api/ask of the THN demo (Workers AI); the model answers from
// them only. It reads, never changes anything, and nothing of a customer is in the files it reads.
(() => {
  if (!self.KHO_STATIC) return
  const see = (tab, more = {}) => self.KHO_STATIC('/api/view', { tab, team: '', ...more }).catch(() => null)
  const cut = (list, n) => list.length > n ? [...list.slice(0, n), `(còn ${num(list.length - n)} dòng nữa, không liệt kê)`] : list
  const left = r => r.status === 'out' ? 'hết hàng' : r.days === null ? 'chưa rõ' : r.days > 365 ? 'trên 1 năm' : r.days + ' ngày'
  const good = r => `${r.product} | ${r.warehouse} | ${[].concat(r.teams).join(', ')} | còn ${num(r.left)} | POS ghi ${r.real === null ? '?' : num(r.real)} | bán ${num(r.per_day)}/ngày | đủ bán ${left(r)}`
  const money = list => list.length ? list.map(m => `${num(m.sum)} ${m.currency || 'VND'} (${num(m.n)} đơn)`).join(', ') : '0'
  const parcel = o => `${o.id} | ${o.team} | ${ORDER[o.status] ?? 'Khác'} | ${SHIP[o.ship] ?? ''} | ${o.carrier || 'chưa có hãng'} | thu ${num(o.cod)} ${o.currency || 'VND'} | ${o.items.map(i => `${i.name} × ${i.quantity}`).join(', ')} | đặt ${time(o.at)} | cập nhật ${time(o.updated)}`
  // words of a question that can name a product: the rest are words every question has
  const COMMON = new Set('con bao nhieu hang kho ton mon nao cua la co khong het sap don team hom nay qua cho toi biet may cai nhung cac the trong tai sao bi duoc can nhap xuat hoan ban ngay tien thu lech doi soat giao van chuyen dang nhat nhieu tong va voi thi roi chua lai'.split(' '))

  /** What the page knows, as text: always the overview, the stock and the goods check; the heavy lists only when asked about. */
  async function context(q) {
    const ask = plain(q), words = ask.split(/[^a-z0-9]+/).filter(w => w.length > 2 && !COMMON.has(w)), code = ask.match(/\d{4,}/)?.[0]
    const [home, stock, recon, places, news] = await Promise.all([see('home'), see('stock'), see('recon', { limit: 2000 }), see('places'), see('news')])
    const out = [`Giờ hiện tại: ${time(Date.now())}. Màn đang mở: ${$('#title')?.textContent || 'Tổng quan'}. Đơn vị hàng: hộp/món.`]
    if (home) {
      out.push(`Số chụp lúc ${time(home.shot)}; đơn tính từ ${day(home.since)} (30 ngày).`,
        `\nTỔNG QUAN (mọi Team): hôm nay ${num(home.today)} đơn; đang giao ${num(home.shipping)} đơn; ${num(home.short)} món hết hoặc sắp hết; đã giao chưa thu: ${money(home.owed)}.`,
        `Đơn 30 ngày theo trạng thái: ${CHIPS.orders.slice(1).map(([k, name]) => `${name} ${num(home.flow[k])}`).join(', ')}.`,
        `Đơn 7 ngày gần nhất: ${home.days.map(d => `${day(d.at)} ${num(d.n)}`).join(', ')}.`,
        'Theo Team (hôm nay | đang giao | giao có vấn đề | món cần nhập):', ...home.teams.map(t => `- ${t.name}: ${num(t.today)} | ${num(t.shipping)} | ${num(t.stuck)} | ${num(t.short)}`),
        'Việc cần xử lý:', ...home.todo.map(x => `- ${x.text}`))
    }
    if (stock) {
      const of = k => stock.list.filter(r => r.status === k), hit = r => { const name = plain(r.product); return words.filter(w => name.includes(w)).length }
      const named = words.length ? stock.list.map(r => [hit(r), r]).filter(x => x[0]).sort((a, b) => b[0] - a[0]).slice(0, 30).map(x => x[1]) : []
      out.push(`\nTỒN KHO: ${num(stock.list.length)} dòng; hết hàng ${num(of('out').length)}, sắp hết ${num(of('low').length)}, đủ hàng ${num(of('ok').length)}. Cột: hàng | kho | Team | còn (bán được) | POS ghi (có trong kho) | tốc độ bán | đủ bán.`)
      if (named.length) out.push('Món khớp câu hỏi:', ...named.map(good))
      out.push(`Sắp hết (tổng ${num(of('low').length)} món, gấp nhất trước):`, ...cut(of('low').map(good), 40), `Hết hàng (tổng ${num(of('out').length)} món):`, ...cut(of('out').map(good), 40))
      const most = [...stock.list].sort((a, b) => b.left - a.left).slice(0, 10); out.push('Tồn nhiều nhất:', ...most.map(good))
    }
    if (recon) {
      const s = recon.sums, row = g => `${GAP[g.kind][0]} | ${g.id || '-'} | ${g.name} | ${g.warehouse || '-'} | ${g.team} | sổ ghi ${g.want === null ? '-' : num(g.want)} | thực tế ${num(g.have)} | lệch ${num(g.have - (g.want ?? 0))} | ${g.at ? time(g.at) : '-'}`
      const by_team = new Map(); for (const g of recon.list) { const t = by_team.get(g.team) ?? by_team.set(g.team, {}).get(g.team); t[g.kind] = (t[g.kind] ?? 0) + 1 }
      out.push('\nĐỐI SOÁT HÀNG (máy tự so theo luật; khớp / lệch):',
        `- Xuất bán so với đơn: ${num(s.sold.ok)} đơn khớp, ${num(s.sold.bad)} lệch (gửi chưa có phiếu xuất ${num(recon.counts.nosold)}, xuất lệch số lượng ${num(recon.counts.amount)}).`,
        `- Hàng hoàn so với phiếu nhập lại: ${num(s.back.ok)} đơn khớp, ${num(s.back.bad)} đơn đã hoàn hoặc hủy sau khi xuất mà chưa có phiếu nhập lại.`,
        `- Đếm thật so với POS: ${num(s.count.ok)} món khớp, ${num(s.count.bad)} lệch.`, `- Tồn âm: ${num(s.below.bad)} dòng dưới 0, ${num(s.below.ok)} dòng không âm.`,
        'Số chỗ lệch theo Team: ' + [...by_team].map(([t, n]) => `${t}: ${Object.entries(n).map(([k, v]) => `${GAP[k][0]} ${num(v)}`).join(', ')}`).join('; ') + '.',
        'Dòng lệch (loại | đơn | hàng | kho | Team | sổ ghi | thực tế | lệch | giờ):', ...Object.keys(GAP).flatMap(k => cut(recon.list.filter(g => g.kind === k).map(row), 15)))
    }
    if (places) out.push('\nKHO: ' + places.list.map(p => `${p.name} (${num(p.goods)} món, ${p.teams.join(', ')})`).join('; ') + '.')
    if (news) out.push('\nTIN BÁO MỚI NHẤT:', ...news.list.slice(0, 8).map(m => `- ${time(m.at)} ${m.text.split('\n')[0]}`))
    // the lists that are megabytes: only when the question is about them
    if (code) {
      const found = [...((await see('orders', { find: code }))?.list ?? []), ...((await see('ship', { find: code }))?.list ?? [])].filter((o, i, all) => all.findIndex(x => x.id === o.id && x.team === o.team) === i)
      out.push(`\nĐƠN KHỚP "${code}" (mã | Team | trạng thái | giao hàng | hãng | tiền thu | hàng | đặt | cập nhật):`, ...(found.length ? cut(found.map(parcel), 8) : ['Không thấy đơn nào trong 30 ngày.']))
    }
    if (/\bket\b|van chuyen|\bgiao\b|ship|hang van|\btre\b|dang hoan|co van de/.test(ask)) {
      const ship = await see('ship', { state: 'stuck', limit: 100 })
      if (ship) out.push(`\nVẬN CHUYỂN: có vấn đề ${num(ship.counts.stuck)}, chờ lấy ${num(ship.counts.wait)}, đang giao ${num(ship.counts.go)}, đang hoàn ${num(ship.counts.back)}.`, 'Đơn giao có vấn đề:', ...cut(ship.list.map(parcel), 15))
    }
    if (/\btien\b|\bcod\b|chua thu|da thu/.test(ask)) {
      const m = await see('money')
      if (m) out.push(`\nĐỐI SOÁT TIỀN: chưa thu ${money(m.owed)}; lệch tiền ${money(m.wrong)}; đã thu ${money(m.paid)}. Đơn cần đối soát: ${num(m.counts.all)} (chưa thu ${num(m.counts.owed)}, lệch ${num(m.counts.wrong)}).`)
    }
    if (/phieu|xuat|nhap/.test(ask) && !/chua nhap|can nhap|chua co phieu|chua xuat/.test(ask)) {
      const m = await see('moves', { limit: 2000 })
      if (m) {
        const named = words.length ? m.list.filter(x => words.some(w => plain(x.name).includes(w))) : []
        out.push(`\nXUẤT NHẬP (số phiếu đang giữ): nhập ${num(m.counts.in)}, hoàn về ${num(m.counts.back)}, xuất bán ${num(m.counts.sold)}, xuất khác ${num(m.counts.out)}.`, ...(named.length ? ['Phiếu của món khớp câu hỏi (giờ | loại | hàng | kho | Team | số lượng):', ...cut(named.map(x => `${time(x.at)} | ${MOVE[x.kind]?.[0] ?? x.kind} | ${x.name} | ${x.warehouse} | ${x.team} | ${num(x.quantity)}`), 15)] : []))
      }
    }
    return out.join('\n').slice(0, 24000)
  }
  if (['localhost', '127.0.0.1'].includes(location.hostname)) self.__khoAiCtx = context // to hold an answer against what was sent

  /** The model's light markdown as safe HTML: bold, lists, lines. */
  function html(text) {
    const bold = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>'), out = []; let list = []
    const flush = () => { if (list.length) { out.push(`<ul>${list.map(x => `<li>${x}</li>`).join('')}</ul>`); list = [] } }
    for (const raw of String(text).split('\n')) { const l = raw.trim(), item = l.match(/^(?:[-*•]|\d+[.)])\s+(.*)$/); if (item) list.push(bold(item[1])); else { flush(); if (l) out.push(`<p>${bold(l.replace(/^#+\s*/, ''))}</p>`) } }
    flush(); return out.join('')
  }

  const SEND = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>', SHUT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>'
  const HINTS = ['Món nào sắp hết?', 'Hàng hoàn chưa nhập lại?', 'Hôm nay bao nhiêu đơn?']
  // the same floating mark as in THN ERP, in the same corner; it gives way to the drawer while that is open
  document.body.insertAdjacentHTML('beforeend', '<button id="cp-open" type="button" aria-label="Mở THN Copilot" aria-haspopup="dialog" aria-expanded="false" aria-controls="cp"><span><img src="cube.svg" alt="" width="74" height="74"></span></button>')
  fetch('cube.svg').then(r => r.ok ? r.text() : '').then(svg => { if (svg.startsWith('<svg')) $('#cp-open span').innerHTML = svg.replace('<svg ', '<svg class="cube3d" width="74" height="74" aria-hidden="true" ') }).catch(() => {}) // drawn in the page, its pieces float
  document.body.insertAdjacentHTML('beforeend', `<aside id="cp" aria-label="THN Copilot" hidden><header><img src="cube.svg" alt="" width="26" height="26"><b>THN Copilot</b><button id="cp-shut" type="button" aria-label="Đóng">${SHUT}</button></header><div id="cp-msgs" aria-live="polite"></div><footer><div id="cp-hints">${HINTS.map(h => `<button type="button">${h}</button>`).join('')}</div><form id="cp-form" autocomplete="off"><input id="cp-q" maxlength="500" placeholder="Hỏi về kho, đơn, đối soát…" aria-label="Hỏi Copilot"><button aria-label="Gửi">${SEND}</button></form></footer></aside>`)
  const box = $('#cp'), msgs = $('#cp-msgs'), history = []; let busy = false
  const open = on => { box.hidden = !on; $('#cp-open').setAttribute('aria-expanded', String(on)); document.documentElement.classList.toggle('cp-on', on); if (on) $('#cp-q').focus(); else $('#cp-open').focus() }
  const add = (who, inner) => { msgs.insertAdjacentHTML('beforeend', `<div class="cp-${who}">${inner}</div>`); msgs.scrollTop = msgs.scrollHeight; return msgs.lastElementChild }
  async function say(q) {
    q = q.trim(); if (!q || busy) return
    busy = true; $('#cp-hints').hidden = true; $('#cp-q').value = ''; add('me', esc(q)); const wait = add('ai wait', '<i></i><i></i><i></i>')
    let answer = ''
    try {
      const r = await fetch('/api/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'kho', q, ctx: await context(q), history: history.slice(-4) }), signal: AbortSignal.timeout(30000) })
      answer = r.ok ? String((await r.json()).answer ?? '') : ''
    } catch {}
    wait.remove(); busy = false
    if (!answer) return void add('ai soft', 'Chưa trả lời được. Thử lại sau.')
    history.push({ role: 'user', content: q }, { role: 'assistant', content: answer }); add('ai', html(answer))
  }
  $('#cp-open').addEventListener('click', () => open(true))
  $('#cp-shut').addEventListener('click', () => open(false))
  $('#cp-form').addEventListener('submit', e => { e.preventDefault(); say($('#cp-q').value) })
  $('#cp-hints').addEventListener('click', e => { const b = e.target.closest('button'); if (b) say(b.textContent) })
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !box.hidden) open(false); if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); open(true) } })
})()
