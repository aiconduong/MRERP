// Port of crm_domain/sim_ladipage.py. ADR-0109 simulation (user 26/11): "điền API vào LadiPage → nhận được số đơn +
// doanh số của từng nhân sự ứng với từng page". Not a regular test; sim_ladipage.test.ts runs it on purpose.
//
// It plays a Leader who pasted the CRM URL + Team key into LadiPage (Tích hợp → API, header Authorization), then
// customers submitting forms on 3 LadiPage pages, JSON and form-urlencoded, exactly as LadiPage posts them (system
// fields link, message_time, ladi_form_id, IP, utm…). Everything goes through the real receiving URL, the real Team
// key check and the real order rules. Synthetic data only.
//
// Python builds on test_webcake_teams.TeamReceiverTests (a Team key, the Webcake config `c`, the CRM context);
// here those come in as a SimulationFixture so the same steps run once that fixture is ported.
import { randomUUID } from 'node:crypto'
import { localDate, now } from '@mrerp/core'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { truth, tupleCmp } from '../../../core/src/extra/crm-products-b-py.js'

export const URL = '/api/v1/crm/webcake-test/receive/'
export const PAGES: Record<string, string> = {
  'den-ngu': 'https://denngu.mrecom.store/den-ngu-tre-em',
  sofa: 'https://sofa-xinh.ladi.site/sofa-mini',
  sach: 'https://sach.mrecom.store/combo-sach',
}
export const REASONS: Record<string, string> = {
  accepted: 'Đã ghi nhận', form_submitted: 'Đã ghi nhận', ads_code_missing_excluded: 'Loại: form thiếu mã Ads',
  invalid_phone_auto_excluded: 'Loại: SĐT sai/giả', duplicate_auto_excluded: 'Loại: đơn lặp',
  radio_identity_unverified: 'Giữ chờ: mã Ads chưa có trong Team', conflicting_ads_code: 'Giữ chờ: 2 mã Ads',
  team_mapping_unavailable: 'Giữ chờ: giá chưa đọc được',
}

export interface SimResponse { status: number; json: any }

/** What TeamReceiverTests.setUp provides (test_webcake_teams port). */
export interface SimulationFixture {
  team: string
  /** The Team key header value (Authorization). */
  shared: string
  /** The Webcake runtime config passed to webcake_webhook.process_pending. */
  c: any
  /** The CRM context (mutable; people are appended to employees). */
  ctx: Record<string, any>
  /** POST to the CRM app (JSON body, or form text with its content type), with CRM_ENV=test and
   * WEBCAKE_ADS_ATTRIBUTION_ENABLED=1 set as the Python test patches os.environ. */
  post(url: string, body: Record<string, any> | string, headers: Record<string, string>): Promise<SimResponse>
  /** process_pending(c) three times with attribution on and webcake_sync.authorize returning ctx. */
  process(): Promise<void>
  /** Runs a database read in the fixture's runtime. */
  query<T = any>(sql: string, params?: unknown[]): Promise<T[]>
}

const pad2 = (n: number) => String(n).padStart(2, '0')
/** urllib.parse.urlencode(dict) */
function urlencode(body: Record<string, any>): string {
  const q = (s: string) => Array.from(Buffer.from(s, 'utf8')).map(b => {
    const ch = String.fromCharCode(b)
    if (/[A-Za-z0-9_.\-~]/.test(ch)) return ch
    return b === 0x20 ? '+' : '%' + b.toString(16).toUpperCase().padStart(2, '0')
  }).join('')
  return Object.entries(body).map(([k, v]) => `${q(k)}=${q(String(v))}`).join('&')
}

export class LadiPageSimulation {
  people: Record<string, any> = {}
  sent: [string, string, string, string, string, number][] = []
  today: string

  constructor(public fx: SimulationFixture) {
    for (const [code, name] of [['LINHTX', 'Linh'], ['DUONG', 'Dương'], ['TULT', 'Tú']]) {
      const person = { uuid: randomUUID(), team_uuid: fx.team, code, name, webcake_eligible: true }
      fx.ctx['employees'].push(person)
      this.people[code] = person
    }
    fx.ctx['performance_employees'] = fx.ctx['employees']
    this.today = localDate(now()) // orders of today (the Team key's report window)
  }

  async ladipage(page: string, ads: string, choice: string, phone: string, minute: number, form = 'json', name = 'Khách', utm = ''): Promise<SimResponse> {
    const link = PAGES[page] + (utm ? '?' + utm : '')
    const [y, m, d] = this.today.split('-')
    const body: Record<string, any> = {
      name, phone, address: 'Số 1, Quận 1', ads, goi_san_pham: choice,
      link, message_time: `${d}/${m}/${y} 00:${pad2(minute)}:00`, ladi_form_id: 'FORM' + page.toUpperCase(),
      IP: '203.0.113.7', 'user-agent': 'Mozilla/5.0', event_id: randomUUID(),
    }
    if (utm) Object.assign(body, { utm_source: 'facebook', utm_campaign: 'camp-' + ads })
    const r = form === 'json'
      ? await this.fx.post(URL, body, { authorization: this.fx.shared })
      : await this.fx.post(URL, urlencode(body), { authorization: this.fx.shared, 'content-type': 'application/x-www-form-urlencoded' })
    this.sent.push([page, ads || '(trống)', choice.split('=')[0].trim().slice(0, 22), phone, form, r.status])
    return r
  }

  process(): Promise<void> {
    return this.fx.process()
  }

  /** The simulation: returns the printed report and the number of accepted orders (must be 8). */
  async test_simulation(): Promise<{ text: string; total: number; rows: [string, string][] }> {
    const out: string[] = []
    const p = (s: string) => out.push(s)
    p('\n=== BƯỚC 1. Leader dán vào LadiPage (Tích hợp → Tài khoản liên kết → API) ===')
    p(`API URL            : https://mrecom.vn${URL}  (chung với Webcake)`)
    p('API content type   : application/json  (form-urlencoded cũng nhận)')
    p('API Request Header : {"Authorization": "Bearer ••••" }  (khóa Team, che 4 ký tự)')
    p('Khớp tên ô         : Họ tên→name · SĐT→phone · Mã Ads→ads · Gói sản phẩm→goi_san_pham')

    p('\n=== BƯỚC 2. Khách gửi form trên 3 page LadiPage ===')
    const cases: [string, string, string, string, number, string, string][] = [
      ['den-ngu', 'LINHTX', 'Buy 1 = 599 PHP + Free shipping', '09171000001', 1, 'json', 'utm_source=facebook&fbclid=abc'],
      ['den-ngu', 'LINHTX', 'Buy 2 = 1099 PHP + Free shipping', '09171000002', 2, 'form', ''],
      ['den-ngu', 'DUONG', 'Buy 1 = 599 PHP + Free shipping', '09171000003', 3, 'json', 'gclid=xyz'],
      ['sofa', 'DUONG', 'Combo 3 = 1599 PHP + 80 PHP Shipping', '09171000004', 4, 'json', ''],
      ['sofa', 'TULT', 'Buy 1 = 899 PHP + Free shipping', '09171000005', 5, 'form', ''],
      ['sofa', 'TULT', 'Buy 1 = 899 PHP + Free shipping', '09171000006', 6, 'json', ''],
      ['sach', 'LINHTX', 'Buy 3 Books = 1299 PHP + Free shipping', '09171000007', 7, 'json', ''],
      ['sach', 'TULT', 'Buy 1 Book = 499 PHP + 80 PHP Shipping', '09171000008', 8, 'json', ''],
      // what must NOT become money:
      ['sach', 'LINHTX', 'Buy 3 Books = 1299 PHP + Free shipping', '09171000007', 7, 'json', ''], // LadiPage resend
      ['sofa', '', 'Buy 1 = 899 PHP + Free shipping', '09171000009', 9, 'json', ''], // empty Ads code
      ['den-ngu', 'MINH', 'Buy 1 = 599 PHP + Free shipping', '09171000010', 10, 'json', ''], // code not in Team
      ['sofa', 'DUONG', 'Buy 1 = 899 PHP + Free shipping', '0999999999', 11, 'json', ''], // fake phone
    ]
    for (const [page, ads, choice, phone, minute, form, utm] of cases) await this.ladipage(page, ads, choice, phone, minute, form, 'Khách', utm)
    p(`${'Page'.padEnd(9)} ${'Mã Ads'.padEnd(8)} ${'Lựa chọn'.padEnd(23)} ${'Kiểu'.padEnd(5)} HTTP`)
    for (const [page, ads, choice, , form, status] of this.sent) p(`${page.padEnd(9)} ${ads.padEnd(8)} ${choice.padEnd(23)} ${form.padEnd(5)} ${status}`)

    p('\n=== BƯỚC 3. Không có Leader nào phải đăng ký page: CRM tự ghi nhận page vào khóa Team ===')
    for (const page of await this.fx.query<any>(
      `SELECT page_id, name FROM crm_domain_webcakeconnectedpage WHERE location LIKE '%mrecom.store%'
       UNION SELECT page_id, name FROM crm_domain_webcakeconnectedpage WHERE location LIKE '%ladi.site%'`)) {
      p(`- ${page.name}  (page_id ${String(page.page_id).slice(0, 8)}…)`)
    }

    await this.process()

    p('\n=== BƯỚC 4. Kết quả từng lượt gửi ===')
    const rows = await this.fx.query<any>('SELECT display_id, payload, receive_count, platform, reason FROM crm_domain_webcakewebhookinbox ORDER BY received_at, display_id')
    for (const r of rows) {
      const page = Object.entries(PAGES).find(([, v]) => String(r.payload['location']).startsWith(v))![0]
      const ads = ((r.payload['fields'] || {})['radio'] || {})['ads']
      p(`${page.padEnd(9)} ${String(truth(ads) ? ads : '(trống)').padEnd(8)} #${String(r.display_id).slice(0, 6)}…  lần nhận ${r.receive_count}  nền tảng ${(r.platform || '-').padEnd(8)}  → ${REASONS[r.reason] ?? r.reason}`)
    }

    p('\n=== BƯỚC 5. Số đơn + doanh số của từng nhân sự theo từng page (đơn đã ghi nhận) ===')
    const table = new Map<string, [string, string, number, PyDecimal]>()
    const by_code = new Map(Object.entries(this.people).map(([k, v]) => [v.uuid as string, k]))
    for (const order of await this.fx.query<any>(
      `SELECT o.amount, s.page_name, s.details, b.employee_uuid FROM crm_domain_webcakereportorder o
         JOIN crm_domain_webcakesourceorder s ON s.id = o.source_id JOIN crm_domain_webcakereportbinding b ON b.id = o.binding_id
        WHERE o.state = 'accepted'`)) {
      const loc = order.details['location'] || ''
      const found = Object.entries(PAGES).find(([, v]) => v.includes(order.page_name || '') || String(loc).startsWith(v))
      const page = found ? found[0] : order.page_name
      const ship = PyDecimal.of(String((order.details['normalized'] || {})['shipping'] || 0))
      const code = by_code.get(String(order.employee_uuid)) ?? '?'
      const k = `${page}\u0000${code}`
      if (!table.has(k)) table.set(k, [page, code, 0, PyDecimal.of('0')])
      const cell = table.get(k)!
      cell[2] += 1
      cell[3] = cell[3].add(PyDecimal.of(order.amount).add(ship))
    }
    const rate = PyDecimal.of('398')
    const money = (v: PyDecimal) => Number(v.quantize('1').toFixedPy()).toLocaleString('en-US')
    p(`${'Page'.padEnd(9)} ${'Nhân sự'.padEnd(8)} ${'Số đơn'.padStart(6)} ${'Doanh số PHP'.padStart(13)} ${'Quy VND (×398)'.padStart(15)}`)
    let count = 0, sum = PyDecimal.of('0')
    for (const [page, code, n, m] of [...table.values()].sort((a, b) => tupleCmp([a[0], a[1]], [b[0], b[1]]))) {
      p(`${page.padEnd(9)} ${code.padEnd(8)} ${String(n).padStart(6)} ${money(m).padStart(13)} ${money(m.mul(rate)).padStart(15)}`)
      count += n
      sum = sum.add(m)
    }
    p(`${'TỔNG'.padEnd(18)} ${String(count).padStart(6)} ${money(sum).padStart(13)} ${money(sum.mul(rate)).padStart(15)}`)
    p('(Báo cáo CRM tính 90% doanh số theo quy định công ty; bảng này là doanh số gốc.)')
    // The simulation is also a check: 8 real orders, 4 that must not count.
    return { text: out.join('\n'), total: count, rows: rows.map((r: any) => [r.display_id, r.reason]) }
  }
}
