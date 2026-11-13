'use strict'
const teams = [
  { id: 'alpha', name: 'Team Ánh Dương', product: 'Sách' },
  { id: 'beta', name: 'Team Bình Minh', product: 'Đồ gia dụng' },
  { id: 'gamma', name: 'Team Sao Mai', product: 'Chăm sóc cá nhân' },
]
const people = [
  { id: 'anh', name: 'Nguyễn Minh Anh', code: 'NV001', team: 'alpha' },
  { id: 'bao', name: 'Trần Quốc Bảo', code: 'NV002', team: 'alpha' },
  { id: 'ha', name: 'Lê Thu Hà', code: 'NV003', team: 'beta' },
  { id: 'long', name: 'Phạm Đức Long', code: 'NV004', team: 'beta' },
  { id: 'mai', name: 'Vũ Ngọc Mai', code: 'NV005', team: 'gamma' },
  { id: 'kiet', name: 'Đỗ Tuấn Kiệt', code: 'NV006', team: 'gamma' },
]
const statuses = { new: ['Chờ xác nhận', 'warn'], confirmed: ['Đã xác nhận', ''], shipping: ['Đang giao', ''], delivered: ['Giao thành công', 'good'], failed: ['Giao thất bại', 'bad'], returned: ['Hoàn hàng', 'bad'], cancelled: ['Đã hủy', ''] }
const statusCycle = ['new', 'new', 'confirmed', 'shipping', 'delivered', 'delivered', 'failed', 'returned', 'cancelled', 'shipping']
const products = [['Bộ sách nấu ăn', 'Sách phát triển bản thân', 'Sách học tiếng Anh'], ['Bình giữ nhiệt', 'Hộp đựng thực phẩm', 'Đèn bàn'], ['Bộ chăm sóc tóc', 'Kem chống nắng', 'Sữa rửa mặt']]
const customers = ['Hoàng Thanh Hương', 'Nguyễn Hải Nam', 'Trần Ngọc Linh', 'Lê Minh Đức', 'Phạm Thảo My', 'Vũ Tuấn Anh', 'Đặng Thu Trang', 'Bùi Quang Huy', 'Đỗ Mai Phương', 'Ngô Hoài An']
const today = '2026-10-08'
const money = n => n == null ? '—' : `${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 }).format(n)} ₫`
const count = n => new Intl.NumberFormat('vi-VN').format(n)
const percent = (a, b) => b ? `${(a / b * 100).toFixed(2).replace('.', ',')}%` : '—'
const dateText = d => `${d.slice(8)}/${d.slice(5, 7)}`
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const norm = v => String(v).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd')
const getPerson = id => people.find(p => p.id === id)
const getTeam = id => teams.find(t => t.id === id)
const teamLeaders = { alpha: 'Lê Quốc Huy', beta: 'Nguyễn Hoàng Nam', gamma: 'Trần Thị Hạnh' }
const sum = (rows, field) => rows.reduce((total, r) => total + r[field], 0)
let orders = Array.from({ length: 60 }, (_, i) => {
  const teamIndex = Math.floor(i / 20), person = people[teamIndex * 2 + i % 2]
  return { id: i + 1, code: `DH-${String(i + 1).padStart(4, '0')}`, date: `2026-10-${String(i % 8 + 1).padStart(2, '0')}`, time: `${String(9 + i % 8).padStart(2, '0')}:${String(i % 6 * 10).padStart(2, '0')}`,
    team: person.team, person: person.id, customer: customers[i % customers.length], phone: i % 13 === 0 ? '' : `0998${String(i + 1).padStart(6, '0')}`, address: `Địa chỉ minh họa ${i + 1}, Hà Nội`,
    product: products[teamIndex][i % 3], quantity: 1 + i % 2, value: 190000 + i % 5 * 60000 + teamIndex * 20000, status: statusCycle[i % 10], source: ['Google Sheet', 'Website', 'POS'][i % 3], codReceived: i % 4 !== 0, contacted: false, history: [] }
})
const costs = []
for (const p of people) for (let day = 1; day <= 8; day++) costs.push({ team: p.team, person: p.id, date: `2026-10-${String(day).padStart(2, '0')}`, amount: 25000 + people.indexOf(p) * 3000 + day * 1500 })
for (const t of teams) for (let day = 1; day <= 8; day++) costs.push({ team: t.id, person: '', date: `2026-10-${String(day).padStart(2, '0')}`, amount: 9000 })
const defaults = { page: 'orders', role: 'leader', team: 'alpha', person: '', period: 'month', from: '2026-10-01', to: '2026-10-31', search: '', status: '', issue: '', group: 'person', n: '1' }
let state = readState(), focusOrder = null, sampleRows = [], importStage = 0, toastTimer
let reportDraft = null, reportFiltersExpanded = true, mobileReportFiltersOpen = false
function readState() {
  const params = new URLSearchParams(location.hash.slice(1))
  const s = { ...defaults, size: '10', ...Object.fromEntries(params) }
  if (s.page === 'ads' && !params.has('to')) s.to = today
  if (!['orders', 'ads', 'issues'].includes(s.page)) s.page = 'orders'
  if (!['leader', 'ads', 'ceo'].includes(s.role)) s.role = 'leader'
  if (s.role !== 'ceo') s.team = 'alpha'
  if (s.team && !getTeam(s.team)) s.team = s.role === 'ceo' ? '' : 'alpha'
  if (s.person && (!getPerson(s.person) || (s.team && getPerson(s.person).team !== s.team))) s.person = ''
  if (s.role === 'ads') s.person = 'anh'
  const validDate = value => /^2026-(09|10)-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value
  if (!validDate(s.from)) s.from = defaults.from
  if (!validDate(s.to)) s.to = defaults.to
  if (!['5', '10', '25', '50', '100'].includes(s.size)) s.size = '10'
  if (!['person', 'day'].includes(s.group)) s.group = 'person'
  return s
}
function writeState(changes, resetPage = true) {
  reportDraft = null
  state = { ...state, ...changes, ...(resetPage ? { n: '1' } : {}) }
  const q = new URLSearchParams(state)
  history.pushState(null, '', `#${q}`); state = readState(); render()
}
function inScope(r) { return (!state.team || r.team === state.team) && (!state.person || r.person === state.person) && r.date >= state.from && r.date <= state.to }
function baseOrders() {
  return orders.filter(o => inScope(o) && (!state.search || norm(state.page === 'ads' ? `${getPerson(o.person).name} ${getPerson(o.person).code}` : `${o.code} ${state.role === 'ads' ? '' : o.customer} ${o.product} ${getPerson(o.person).name} ${getPerson(o.person).code}`).includes(norm(state.search))))
}
function visibleCosts() {
  return costs.filter(c => inScope(c) && (!state.search || state.page !== 'ads' || (c.person && norm(`${getPerson(c.person).name} ${getPerson(c.person).code}`).includes(norm(state.search)))))
}
function confirmed(o) { return !['new', 'cancelled'].includes(o.status) }
function issueFor(o) {
  const issues = []
  if (!o.phone) issues.push(['missing', 'Thiếu số điện thoại'])
  if (o.status === 'new' && o.date < '2026-10-07' && !o.contacted) issues.push(['pending', 'Chưa xác nhận sau 24 giờ'])
  if (o.status === 'failed') issues.push(['delivery', 'Giao thất bại'])
  if (o.status === 'returned') issues.push(['return', 'Đơn hoàn cần kiểm tra'])
  if (o.status === 'delivered' && !o.codReceived) issues.push(['cod', 'Đã giao · chưa nhận COD'])
  return issues
}
function badge(o) { const [label, style] = statuses[o.status]; return `<span class="badge ${style}">${label}</span>` }
function personOptions() { return people.filter(p => (!state.team || p.team === state.team) && (state.role !== 'ads' || p.id === 'anh')) }
function render() {
  const active = document.activeElement, activeId = active?.id, cursor = active?.type === 'search' ? active.selectionStart : null
  document.getElementById('role').value = state.role
  document.getElementById('main').classList.toggle('report-page', state.page === 'ads')
  document.querySelectorAll('[data-page]').forEach(a => { if (a.dataset.page === state.page) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current') })
  document.getElementById('issue-count').textContent = baseOrders().filter(o => issueFor(o).length).length
  const titles = { orders: ['Bảng bán hàng', 'Từ khách để lại thông tin đến đơn giao thành công.'], ads: ['Hiệu quả Ads', 'Chi phí và kết quả bán hàng trong cùng một kỳ.'], issues: ['Cần xử lý', 'Nhìn rõ điểm vướng và mở đúng đơn để kiểm tra.'] }
  const [title, description] = titles[state.page]
  const rows = baseOrders(), confirmedRows = rows.filter(confirmed), delivered = rows.filter(o => o.status === 'delivered'), spend = sum(visibleCosts(), 'amount')
  if (state.page === 'ads') {
    document.getElementById('main').innerHTML = renderReport(rows)
    if (activeId) document.getElementById(activeId)?.focus()
    return
  }
  document.getElementById('main').innerHTML = `<header class="heading"><div><h1>${title}</h1><p>${description}</p></div>${state.page === 'orders' && state.role !== 'ads' ? '<button class="primary" data-import>Thử nhập Excel</button>' : ''}</header>
    <section class="filters" aria-label="Bộ lọc bán hàng"><div class="period-label"><span id="period-label">Khoảng thời gian</span><div class="quick-period" role="group" aria-labelledby="period-label">${[['today', 'Hôm nay'], ['yesterday', 'Hôm qua'], ['week', '7 ngày'], ['month', 'Tháng này']].map(([id, text]) => `<button data-period="${id}" class="${state.period === id ? 'active' : ''}" aria-pressed="${state.period === id}">${text}</button>`).join('')}</div></div>
    <label>Từ ngày<input type="date" id="from" value="${esc(state.from)}" min="2026-10-01" max="2026-10-31"></label><label>Đến ngày<input type="date" id="to" value="${esc(state.to)}" min="2026-10-01" max="2026-10-31"></label>
    <label>Team<select id="team" ${state.role !== 'ceo' ? 'disabled' : ''}>${state.role === 'ceo' ? '<option value="">Tất cả Team</option>' : ''}${teams.filter(t => state.role === 'ceo' || t.id === 'alpha').map(t => `<option value="${t.id}" ${state.team === t.id ? 'selected' : ''}>${t.name}</option>`).join('')}</select></label>
    <label>Nhân sự<select id="person" ${state.role === 'ads' ? 'disabled' : ''}>${state.role !== 'ads' ? '<option value="">Tất cả nhân sự</option>' : ''}${personOptions().map(p => `<option value="${p.id}" ${state.person === p.id ? 'selected' : ''}>${p.name}</option>`).join('')}</select></label></section>
    ${state.from > state.to ? '<div class="notice" role="alert">Ngày bắt đầu phải trước ngày kết thúc. Chọn lại khoảng ngày.</div>' : ''}
    <dl class="totals"><div class="total"><dt>Yêu cầu mua hàng</dt><dd>${count(rows.length)} <small>yêu cầu</small></dd></div><div class="total"><dt>Đơn đã xác nhận</dt><dd>${count(confirmedRows.length)} <small>đơn</small></dd></div><div class="total"><dt>Giá trị giao thành công</dt><dd>${money(sum(delivered, 'value'))}</dd></div><div class="total"><dt>Chi phí quảng cáo</dt><dd>${money(spend)}</dd></div></dl>
    ${state.page === 'ads' ? renderReport(rows) : renderLedger(rows)}
    <details class="definitions"><summary>Cách hiểu các số liệu trong demo</summary><p>Yêu cầu mua hàng là thông tin khách gửi. Đơn đã xác nhận không gồm yêu cầu đang chờ và đơn đã hủy. Giá trị giao thành công là giá trị các đơn có trạng thái giao thành công, chưa phải tiền đã nhận.</p><p>Đơn lọc theo ngày tạo; chi phí theo ngày phát sinh. Chi phí chung Team giữ riêng. CPQC / giá trị xác nhận là so sánh tổng hợp trong kỳ, không phải ROAS chiến dịch. Không tính lợi nhuận hoặc so điểm giữa các Team.</p><p>Trạng thái và thao tác là đề xuất để duyệt. Chuyển vai trò chỉ minh họa cách xem; demo không có xác thực hoặc phân quyền server. Tải lại trang sẽ bỏ các thay đổi mô phỏng.</p></details>`
  if (activeId) { const node = document.getElementById(activeId); node?.focus(); if (cursor != null && node?.type === 'search') node.setSelectionRange(cursor, cursor) }
}
function renderLedger(rows) {
  const issuesPage = state.page === 'issues'
  const groups = issuesPage ? [['', 'Tất cả cần xử lý'], ['pending', 'Chờ xác nhận lâu'], ['missing', 'Thiếu thông tin'], ['delivery', 'Giao thất bại'], ['return', 'Đơn hoàn'], ['cod', 'COD chưa nhận']] : [['', 'Tất cả'], ['new', 'Chờ xác nhận'], ['confirmed', 'Đã xác nhận'], ['shipping', 'Đang giao'], ['delivered', 'Đã giao'], ['problem', 'Có vấn đề']]
  const matches = (o, id) => issuesPage ? issueFor(o).some(([key]) => !id || key === id) : !id || (id === 'problem' ? issueFor(o).length > 0 : o.status === id)
  const current = issuesPage ? state.issue : state.status
  const filtered = rows.filter(o => matches(o, current)).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)
  const pages = Math.max(1, Math.ceil(filtered.length / 10)), page = Math.min(pages, Math.max(1, parseInt(state.n, 10) || 1)), start = (page - 1) * 10
  return `<div class="view-tools"><label class="search-box">Tìm trong bảng<input id="search" type="search" placeholder="Mã đơn, khách, nhân sự, sản phẩm…" value="${esc(state.search)}"></label><p class="view-description">${getTeam(state.team)?.product || 'Nhiều nhóm sản phẩm'} · ${dateText(state.from)}–${dateText(state.to)}/2026 · ${filtered.length} ${issuesPage ? 'đơn cần kiểm tra' : 'bản ghi'}</p></div>
    <div class="chips" aria-label="${issuesPage ? 'Loại vấn đề' : 'Trạng thái đơn'}">${groups.map(([id, label]) => `<button data-${issuesPage ? 'issue' : 'status'}="${id}" class="${current === id ? 'active' : ''}" aria-pressed="${current === id}">${label}<span>${rows.filter(o => matches(o, id)).length}</span></button>`).join('')}</div>
    <div class="ledger" role="region" tabindex="0" aria-label="${issuesPage ? 'Bảng đơn cần xử lý' : 'Bảng bán hàng minh họa'}"><table class="order-table"><thead><tr><th>Mã / Ngày</th><th>Khách hàng</th><th>Sản phẩm</th><th>Người phụ trách</th><th class="number">Giá trị</th><th>${issuesPage ? 'Cần kiểm tra' : 'Trạng thái'}</th></tr></thead><tbody>${filtered.slice(start, start + 10).map(o => `<tr><td><button class="record-button" data-open="${o.id}" aria-label="Xem ${o.code}">${o.code}</button><small>${dateText(o.date)} · ${o.time}</small></td><td class="nowrap">${state.role === 'ads' ? '<span class="muted">Đã ẩn thông tin khách</span>' : `${o.customer}<small>${o.phone || 'Chưa có số điện thoại'}</small>`}</td><td>${o.product}<small>${o.quantity} sản phẩm · ${o.source}</small></td><td class="nowrap">${getPerson(o.person).name}<small>${getPerson(o.person).code} · ${getTeam(o.team).name}</small></td><td class="number">${money(o.value)}</td><td class="nowrap">${issuesPage ? issueFor(o).map(([, label]) => `<span class="badge bad">${label}</span>`).join('<br>') : `${badge(o)}${issueFor(o).length ? `<small class="text-bad">${issueFor(o)[0][1]}</small>` : ''}`}</td></tr>`).join('')}</tbody></table>${filtered.length ? '' : `<div class="empty"><h2>${issuesPage ? 'Không có đơn cần xử lý trong bộ lọc này' : 'Không tìm thấy dữ liệu phù hợp'}</h2><p>Thử chọn cả tháng hoặc bỏ bộ lọc tìm kiếm.</p><button data-reset>Bỏ bộ lọc</button></div>`}</div>
    <footer class="paging"><span>${filtered.length ? `${start + 1}–${Math.min(start + 10, filtered.length)} / ${filtered.length} bản ghi` : '0 bản ghi'} · 10 dòng/trang</span><div class="buttons"><button data-paging="${page - 1}" ${page === 1 ? 'disabled' : ''}>Trước</button><span>${page} / ${pages}</span><button data-paging="${page + 1}" ${page === pages ? 'disabled' : ''}>Sau</button></div></footer>
    <p class="table-note">${issuesPage ? 'Chọn mã đơn để xem nguồn, trạng thái và lần liên hệ gần nhất. Một đơn có thể có nhiều vấn đề.' : 'Chọn mã đơn để mở chi tiết. Yêu cầu mua hàng đang chờ được tách khỏi đơn đã xác nhận.'}</p>`
}
function reportStats(rows, spend) {
  const confirmedRows = rows.filter(confirmed), delivered = rows.filter(o => o.status === 'delivered')
  return { requests: rows.length, confirmed: confirmedRows.length, delivered: delivered.length, value: sum(confirmedRows, 'value'), deliveredValue: sum(delivered, 'value'), spend }
}
function reportCells(s) {
  return `<td class="number">${money(s.spend)}</td><td class="number">${money(s.value)}</td><td class="number">${count(s.confirmed)}</td><td class="number">${percent(s.spend, s.value)}</td>`
}
function reportFilterForm() {
  const d = reportDraft ||= { from: state.from, to: state.to, team: state.team, person: state.person, search: state.search, period: state.period }
  const options = people.filter(p => (!d.team || p.team === d.team) && (state.role !== 'ads' || p.id === 'anh'))
  return `<form id="report-filters" class="report-filter-form">
    <div class="report-source"><span>Nguồn báo cáo</span><strong>Dữ liệu demo</strong><small>Đơn hàng + chi phí mẫu</small></div>
    <div class="report-presets" role="group" aria-label="Chọn nhanh khoảng ngày">${[['today','Hôm nay'],['yesterday','Hôm qua'],['week','7 ngày'],['thisweek','Tuần này'],['month','Tháng này'],['lastmonth','Tháng trước']].map(([id,label]) => `<button type="button" data-period="${id}" aria-pressed="${state.period === id}" class="${state.period === id ? 'active' : ''}">${label}</button>`).join('')}</div>
    <label>Từ ngày<input type="date" id="report-from" value="${esc(d.from)}" min="2026-09-01" max="2026-10-31" required></label>
    <label>Đến ngày<input type="date" id="report-to" value="${esc(d.to)}" min="2026-09-01" max="2026-10-31" required></label>
    <label>Team<select id="report-team" ${state.role !== 'ceo' ? 'disabled' : ''}>${state.role === 'ceo' ? '<option value="">Tất cả Team</option>' : ''}${teams.filter(t => state.role === 'ceo' || t.id === 'alpha').map(t => `<option value="${t.id}" ${d.team === t.id ? 'selected' : ''}>${t.name}</option>`).join('')}</select></label>
    <label>Tìm nhân sự<input type="search" id="report-search" value="${esc(d.search)}" placeholder="Tên hoặc mã nhân sự…"></label>
    <label>Nhân sự<select id="report-person" ${state.role === 'ads' ? 'disabled' : ''}>${state.role !== 'ads' ? '<option value="">Tất cả nhân sự</option>' : ''}${options.map(p => `<option value="${p.id}" ${d.person === p.id ? 'selected' : ''}>${p.name}</option>`).join('')}</select></label>
    <p class="report-filter-hint">Chọn điều kiện rồi bấm Áp dụng. Nút chọn nhanh lọc ngay.</p><p id="report-filter-error" role="alert" hidden></p>
    <div class="report-filter-actions"><button class="primary" type="submit">Áp dụng</button><button type="button" data-report-reset>Xóa lọc</button></div>
  </form>`
}
function renderReport(rows) {
  const spendRows = visibleCosts(), shared = sum(spendRows.filter(c => !c.person), 'amount')
  const scopedPeople = personOptions().filter(p => (!state.person || p.id === state.person) && (!state.search || norm(`${p.name} ${p.code}`).includes(norm(state.search))) && (rows.some(o => o.person === p.id) || spendRows.some(c => c.person === p.id)))
  const groups = state.group === 'person' ? scopedPeople.map(p => ({ label: p.name, code: p.code, team: getTeam(p.team).name, leader: teamLeaders[p.team], id: p.id, stats: reportStats(rows.filter(o => o.person === p.id), sum(spendRows.filter(c => c.person === p.id), 'amount')) })) : [...new Set([...rows.map(o => o.date), ...spendRows.map(c => c.date)])].sort().reverse().map(day => ({ label: `${dateText(day)}/2026`, code: '', team: getTeam(state.team)?.name || 'Toàn công ty', leader: state.team ? teamLeaders[state.team] : '—', id: day, stats: reportStats(rows.filter(o => o.date === day), sum(spendRows.filter(c => c.date === day), 'amount')) }))
  const total = reportStats(rows, sum(spendRows, 'amount')), size = Number(state.size), pages = Math.max(1, Math.ceil(groups.length / size)), page = Math.min(pages, Math.max(1, Number(state.n) || 1)), start = (page - 1) * size
  return `<header class="heading report-heading"><div><h1>Hiệu quả Ads</h1><p>Báo cáo tổng hợp theo nhân sự và ngày.</p></div><div class="report-switch"><button data-group="person" class="${state.group === 'person' ? 'active' : ''}" aria-pressed="${state.group === 'person'}">Theo nhân sự</button><button data-group="day" class="${state.group === 'day' ? 'active' : ''}" aria-pressed="${state.group === 'day'}">Theo ngày</button></div></header>
    <div class="report-workspace ${reportFiltersExpanded ? '' : 'filters-collapsed'}" data-mobile-open="${mobileReportFiltersOpen}">
    <aside class="report-filter-panel" aria-label="Bộ lọc báo cáo"><div class="report-filter-heading"><h2 id="report-filter-title" tabindex="-1">Bộ lọc</h2><button id="report-filter-toggle" data-report-toggle aria-label="${reportFiltersExpanded ? 'Thu gọn bộ lọc' : 'Mở bộ lọc'}" aria-expanded="${reportFiltersExpanded}" aria-controls="report-filters"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${reportFiltersExpanded ? 'm14 6-6 6 6 6' : 'm10 6 6 6-6 6'}"/></svg></button></div>${reportFilterForm()}</aside>
    <section class="report-results" aria-label="Kết quả báo cáo"><header class="report-result-heading"><div><h2>Toàn kỳ ${dateText(state.from)}–${dateText(state.to)}/2026 · ${state.group === 'person' ? 'theo nhân sự' : 'theo ngày'}</h2><p>${groups.length} ${state.group === 'person' ? 'nhân sự' : 'ngày'} · Tiền: VND · Dữ liệu minh họa</p></div><button class="mobile-report-toggle" data-report-toggle aria-expanded="${mobileReportFiltersOpen}" aria-controls="report-filters">${mobileReportFiltersOpen ? 'Đóng bộ lọc' : 'Bộ lọc'}</button></header>
    <div class="report-table-scroll" role="region" tabindex="0" aria-label="Bảng tổng hợp hiệu quả Ads"><table class="report-table"><colgroup><col class="col-index"><col class="col-team"><col class="col-person"><col class="col-leader"><col class="col-money"><col class="col-money"><col class="col-count"><col class="col-ratio"></colgroup><thead><tr><th scope="col" class="report-index">STT</th><th scope="col">Team</th><th scope="col" class="report-identity">${state.group === 'person' ? 'Nhân sự' : 'Ngày'}</th><th scope="col">Leader</th><th scope="col" class="number">CPQC</th><th scope="col" class="number">Doanh thu</th><th scope="col" class="number">Số đơn</th><th scope="col" class="number">% CPQC /<br>Doanh thu</th></tr><tr class="report-total"><td colspan="2"></td><th scope="row" class="report-identity">TỔNG CỘNG</th><td></td>${reportCells(total)}</tr></thead><tbody>${groups.slice(start,start + size).map((g,i) => `<tr data-summary="${g.id}"><td class="number report-index">${start + i + 1}</td><td>${g.team}</td><td class="report-identity"><button class="record-button" data-drill="${g.id}">${g.label}</button>${g.code ? `<small>${g.code}</small>` : ''}</td><td>${g.leader}</td>${reportCells(g.stats)}</tr>`).join('')}${state.group === 'person' && shared ? `<tr class="report-shared"><td colspan="2"></td><td class="report-identity">Chi phí chung Team<small>Không chia cho nhân sự</small></td><td>—</td><td class="number">${money(shared)}</td><td class="number">—</td><td class="number">—</td><td class="number">—</td></tr>` : ''}</tbody></table>${groups.length ? '' : '<div class="empty"><h2>Không có dữ liệu trong bộ lọc này</h2><p>Thử chọn Tháng này hoặc Xóa lọc để xem dữ liệu mẫu.</p><button data-report-reset>Xóa lọc</button></div>'}</div>
    <footer class="report-paging"><span>${groups.length ? `${start + 1}–${Math.min(start + size, groups.length)} / ${groups.length} ${state.group === 'person' ? 'nhân sự' : 'ngày'}` : '0 dòng'}<small>Tổng cộng tính toàn bộ kết quả đã lọc.</small></span><label>Dòng/trang<select id="report-size">${[5,10,25,50,100].map(n => `<option value="${n}" ${size === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label><div class="buttons"><button data-paging="${page-1}" ${page === 1 ? 'disabled' : ''}>Trước</button><span>${page} / ${pages}</span><button data-paging="${page+1}" ${page === pages ? 'disabled' : ''}>Sau</button></div></footer>
    <p class="report-drill-hint">Bấm ${state.group === 'person' ? 'tên nhân sự' : 'ngày'} để kiểm tra các đơn liên quan. Cuộn ngang để xem đủ cột.</p>
    <details class="definitions report-definitions"><summary>Cách tính & nguồn dữ liệu minh họa</summary><p>Bốn chỉ số trọng tâm: CPQC, Doanh thu, Số đơn và % CPQC/Doanh thu. Trong demo, Số đơn lấy các đơn đã xác nhận (không gồm chờ xác nhận/hủy), Doanh thu lấy giá trị của các đơn đó. Đây là cách tính minh họa; định nghĩa theo Sheet Leader chưa được chốt. Doanh thu ở đây chưa phải tiền đã nhận.</p><p>CPQC là chi phí mẫu theo ngày phát sinh. Chi phí chung Team giữ riêng, không chia xuống nhân sự. Tổng tỷ lệ = tổng CPQC ÷ tổng Doanh thu × 100; không lấy trung bình tỷ lệ các dòng. Doanh thu bằng 0 hiện —.</p><p>File và ảnh tham khảo chỉ hướng dẫn bố cục; demo không kết nối Sheet/POS, không nhập báo cáo KNERP, không xác thực hoặc lưu dữ liệu. Tất cả tên và số liệu là giả.</p></details></section></div>`
}
function applyReportFilters() {
  const d = reportDraft, error = document.getElementById('report-filter-error')
  if (!d || !d.from || !d.to || d.from > d.to) { error.hidden = false; error.textContent = 'Từ ngày phải trước hoặc bằng Đến ngày. Chọn lại khoảng ngày.'; return }
  mobileReportFiltersOpen = false
  writeState({ ...d })
  document.querySelector('.report-result-heading h2')?.setAttribute('tabindex','-1')
  document.querySelector('.report-result-heading h2')?.focus()
}

function openOrder(id) {
  const o = orders.find(o => o.id === Number(id)); if (!o || !inScope(o)) return
  focusOrder = o.id
  const issues = issueFor(o), d = document.getElementById('detail')
  d.innerHTML = `<div class="drawer-heading"><div><h2 id="detail-title">${o.code}</h2><p>${dateText(o.date)}/2026 · ${o.time} · ${o.source}</p></div><button data-close="detail" autofocus>Đóng</button></div>
    ${issues.length ? `<div class="issue-note"><strong>Cần kiểm tra</strong><br>${issues.map(([, text]) => text).join('<br>')}</div>` : ''}
    ${state.role === 'ads' ? `<section><h3>Người phụ trách</h3><p>${getPerson(o.person).name} · ${getPerson(o.person).code}</p><p class="muted">Thông tin liên hệ khách chỉ hiển thị với Leader/CEO trong demo.</p></section>` : `<section><h3>Khách hàng</h3><dl class="facts"><div><dt>Họ tên</dt><dd>${o.customer}</dd></div><div><dt>Điện thoại</dt><dd>${o.phone || 'Chưa có dữ liệu'}</dd></div><div><dt>Địa chỉ minh họa</dt><dd>${o.address}</dd></div><div><dt>Người phụ trách</dt><dd>${getPerson(o.person).name}<small> · ${getPerson(o.person).code}</small></dd></div></dl></section>`}
    <section><h3>Sản phẩm và giá trị</h3><div class="product-line"><div><strong>${o.product}</strong><small>${o.quantity} sản phẩm · ${getTeam(o.team).product}</small></div><strong class="number">${money(o.value)}</strong></div></section>
    <section><h3>Ba trạng thái riêng</h3><dl class="state-list"><div><dt>Xử lý đơn</dt><dd>${['new', 'cancelled'].includes(o.status) ? statuses[o.status][0] : 'Đã xác nhận'}</dd></div><div><dt>Giao hàng</dt><dd>${['new', 'confirmed', 'cancelled'].includes(o.status) ? 'Chưa bàn giao' : badge(o)}</dd></div><div><dt>Nhận tiền</dt><dd>${o.status !== 'delivered' ? 'Chưa có dữ liệu' : o.codReceived ? '<span class="badge good">Đã nhận COD</span>' : '<span class="badge warn">Chưa nhận COD</span>'}</dd></div></dl></section>
    ${state.role !== 'ads' ? `<section><h3>Theo dõi xử lý</h3><p class="muted">${o.contacted ? 'Đã ghi nhận liên hệ trong demo.' : 'Chưa ghi nhận lần liên hệ trong demo.'}</p><button class="primary" data-contact="${o.id}" ${o.contacted ? 'disabled' : ''}>${o.contacted ? 'Đã ghi nhận liên hệ' : 'Mô phỏng đã liên hệ khách'}</button><small>Thao tác minh họa; không tự xác nhận đơn hoặc đổi trạng thái giao hàng.</small></section>` : ''}
    <details open><summary>Lịch sử minh họa</summary><ol class="timeline"><li>Khách gửi thông tin mua hàng<small>${dateText(o.date)}/2026 · ${o.time} · ${o.source}</small></li>${confirmed(o) ? '<li>Đơn được xác nhận<small>Trạng thái minh họa từ lần nhập</small></li>' : ''}${o.history.map(text => `<li>${text}<small>08/10/2026 · Thao tác mô phỏng</small></li>`).join('')}</ol></details><p class="table-note">Nguồn: bản ghi giả ${o.source}. Demo chỉ minh họa cách xem và điều tra đơn.</p>`
  if (!d.open) d.showModal(); else d.querySelector('[data-close]')?.focus()
}
function notify(text) { const t = document.getElementById('toast'); clearTimeout(toastTimer); t.textContent = text; t.hidden = false; toastTimer = setTimeout(() => { t.hidden = true }, 3500) }
function showImport(stage = 0) {
  importStage = stage
  const d = document.getElementById('import')
  if (!stage) {
    const team = state.team || 'alpha', person = state.person || people.find(p => p.team === team).id
    sampleRows = Array.from({ length: 3 }, (_, i) => ({ ...orders.find(o => o.person === person), id: Math.max(...orders.map(o => o.id)) + i + 1, code: `DH-${String(Math.max(...orders.map(o => o.id)) + i + 1).padStart(4, '0')}`, customer: ['Nguyễn Thảo Nguyên', 'Lê Quang Minh', 'Trần Khánh Linh'][i], phone: `099900000${i}`, date: today, time: '15:30', status: 'new', contacted: false, source: 'Google Sheet', history: [] }))
  }
  d.innerHTML = `<div class="drawer-heading"><div><h2 id="import-title">Thử luồng nhập Excel</h2><p>Dùng file minh họa có sẵn, không đọc file thật.</p></div><button data-close="import" autofocus>Đóng</button></div><div class="steps"><${stage === 0 ? 'strong' : 'span'}>Chọn file mẫu</${stage === 0 ? 'strong' : 'span'}><${stage === 1 ? 'strong' : 'span'}>Xem trước</${stage === 1 ? 'strong' : 'span'}><${stage === 2 ? 'strong' : 'span'}>Kết quả</${stage === 2 ? 'strong' : 'span'}></div>
    ${stage === 0 ? `<div class="sample-file"><strong>don-hang-minh-hoa.xlsx</strong><p>3 yêu cầu mua mới · ${getTeam(sampleRows[0].team).name}<br>Đã có mã nhân sự để minh họa khớp dữ liệu.</p><button class="primary" data-preview>Xem trước file mẫu</button></div>` : stage === 1 ? `<p><strong>3 dòng hợp lệ</strong> · ${getPerson(sampleRows[0].person).name}</p><div class="ledger"><table><thead><tr><th>Khách minh họa</th><th>Sản phẩm</th><th class="number">Giá trị</th></tr></thead><tbody>${sampleRows.map(o => `<tr><td>${o.customer}</td><td>${o.product}</td><td class="number">${money(o.value)}</td></tr>`).join('')}</tbody></table></div><p class="table-note">Bấm xác nhận sẽ thêm 3 dòng vào demo. Không ghi database.</p><div class="import-footer"><button data-import-back>Quay lại</button><button class="primary" data-commit>Xác nhận vào demo</button></div>` : '<div class="empty"><h2>Đã thêm 3 yêu cầu vào demo</h2><p>Các số tổng và bộ lọc đã cập nhật theo dữ liệu mới.</p><button class="primary" data-import-done>Xem bảng bán hàng</button></div>'}`
  if (!d.open) d.showModal()
}
document.addEventListener('click', e => {
  const b = e.target.closest('button,a'); if (!b) return
  if (b.dataset.page) { if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; e.preventDefault(); writeState({ page: b.dataset.page, search: '', status: '', issue: '' }); return }
  if (b.hasAttribute('data-period')) { const ranges = { today: [today, today], yesterday: ['2026-10-07', '2026-10-07'], week: ['2026-10-02', today], thisweek: ['2026-10-05', today], month: ['2026-10-01', state.page === 'ads' ? today : '2026-10-31'], lastmonth: ['2026-09-01', '2026-09-30'] }; const [from, to] = ranges[b.dataset.period]; writeState({ period: b.dataset.period, from, to }); return }
  if (b.hasAttribute('data-report-toggle')) { if (innerWidth <= 900) mobileReportFiltersOpen = !mobileReportFiltersOpen; else reportFiltersExpanded = !reportFiltersExpanded; render(); document.querySelector(innerWidth <= 900 ? (mobileReportFiltersOpen ? '#report-filter-title' : '.mobile-report-toggle') : '#report-filter-toggle')?.focus(); return }
  if (b.hasAttribute('data-report-reset')) { mobileReportFiltersOpen = false; writeState({ from: defaults.from, to: today, period: 'month', search: '', person: state.role === 'ads' ? 'anh' : '', team: state.role === 'ceo' ? '' : 'alpha' }); return }
  if (b.hasAttribute('data-status')) writeState({ status: b.dataset.status })
  if (b.hasAttribute('data-issue')) writeState({ issue: b.dataset.issue })
  if (b.hasAttribute('data-group')) writeState({ group: b.dataset.group })
  if (b.hasAttribute('data-open')) openOrder(b.dataset.open)
  if (b.hasAttribute('data-drill')) writeState({ page: 'orders', search: '', status: '', ...(state.group === 'person' ? { person: b.dataset.drill, team: getPerson(b.dataset.drill).team } : { period: 'custom', from: b.dataset.drill, to: b.dataset.drill }) })
  if (b.hasAttribute('data-reset')) writeState({ search: '', status: '', issue: '', person: state.role === 'ads' ? 'anh' : '', period: 'month', from: defaults.from, to: defaults.to })
  if (b.hasAttribute('data-paging')) writeState({ n: b.dataset.paging }, false)
  if (b.hasAttribute('data-close')) document.getElementById(b.dataset.close).close()
  if (b.hasAttribute('data-contact')) { const o = orders.find(o => o.id === Number(b.dataset.contact)); o.contacted = true; o.history.push(`Ghi nhận đã liên hệ bởi ${state.role === 'ads' ? 'Nguyễn Minh Anh' : state.role === 'leader' ? 'Lê Quốc Huy' : 'Nguyễn Hoàng Nam'}`); render(); openOrder(o.id); notify('Đã ghi nhận trong demo. Không lưu vào hệ thống.') }
  if (b.hasAttribute('data-import')) showImport()
  if (b.hasAttribute('data-preview')) showImport(1)
  if (b.hasAttribute('data-import-back')) showImport(0)
  if (b.hasAttribute('data-commit') && importStage === 1) { importStage = -1; b.disabled = true; b.textContent = 'Đang mô phỏng nhập…'; setTimeout(() => { if (!document.getElementById('import').open) { importStage = 0; return } orders.push(...sampleRows); render(); showImport(2) }, 500) }
  if (b.hasAttribute('data-import-done')) { document.getElementById('import').close(); writeState({ page: 'orders', search: '', status: 'new', issue: '', from: defaults.from, to: defaults.to, period: 'month' }); notify('Đã thêm 3 dòng dữ liệu giả.') }
})
document.addEventListener('change', e => {
  const id = e.target.id
  if (id === 'report-size') { writeState({ size: e.target.value }); return }
  if (id.startsWith('report-') && reportDraft) {
    const field = id.slice(7)
    if (['from','to','team','person'].includes(field)) {
      reportDraft[field] = e.target.value
      if (field === 'from' || field === 'to') reportDraft.period = 'custom'
      if (field === 'team') { reportDraft.person = ''; const select = document.getElementById('report-person'); select.innerHTML = '<option value="">Tất cả nhân sự</option>' + people.filter(p => !reportDraft.team || p.team === reportDraft.team).map(p => `<option value="${p.id}">${p.name}</option>`).join('') }
    }
    return
  }
  if (id === 'role') writeState({ role: e.target.value, team: e.target.value === 'ceo' ? '' : 'alpha', person: e.target.value === 'ads' ? 'anh' : '', search: '', status: '', issue: '' })
  if (id === 'team') writeState({ team: e.target.value, person: '', search: '' })
  if (id === 'person') writeState({ person: e.target.value, search: '' })
  if (id === 'from' || id === 'to') writeState({ [id]: e.target.value, period: 'custom' })
})
let searchTimer
document.addEventListener('input', e => { if (e.target.id === 'report-search' && reportDraft) reportDraft.search = e.target.value; if (e.target.id === 'search') { clearTimeout(searchTimer); const value = e.target.value; searchTimer = setTimeout(() => writeState({ search: value }), 150) } })
document.addEventListener('submit', e => { if (e.target.id === 'report-filters') { e.preventDefault(); applyReportFilters() } })
document.getElementById('detail').addEventListener('close', () => { document.querySelector(`[data-open="${focusOrder}"]`)?.focus() })
window.addEventListener('popstate', () => { reportDraft = null; for (const d of document.querySelectorAll('dialog[open]')) d.close(); state = readState(); render() })
window.addEventListener('hashchange', () => { reportDraft = null; state = readState(); render() })
render()
