// Rules every request follows, through the HTTP API: files, one decision per round, send back, cancel, delegation,
// who sees what, the archive, settings and reminders. Ported from approval_domain/tests.py; since the first flows are gone
// (ADR 20261225-bo-quy-trinh-yeu-cau-cu) they run on a purchase (Leader, Sếp duyệt, the keeper of the fund) and on signing requests.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { localDate } from '@mrerp/core'
import { type TestApp, erpTestApp, makeEmployee, makeLeader, makeTeam, makeUser } from '../platform/testing.js'
import { _set_send } from './channels.js'
import * as services from './services.js'
import { emit_reminders_now } from './tasks.js'
import { register } from './urls.js'

const BASE = '/api/v1/approvals'
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)])

interface Upload { name: string; data: Buffer; type: string }
const png = (name = 'hoa-don.png'): Upload => ({ name, data: PNG, type: 'image/png' })

function multipart(fields: Record<string, unknown>, files: Upload[] = [], fileField = 'files') {
  const boundary = 'BoUnDaRyerpapprovalb'
  const parts: Buffer[] = []
  for (const [k, v] of Object.entries(fields)) {
    if (v === null || v === undefined) continue
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${String(v)}\r\n`))
  }
  for (const f of files) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${fileField}"; filename="${f.name}"\r\nContent-Type: ${f.type}\r\n\r\n`))
    parts.push(f.data, Buffer.from('\r\n'))
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`))
  return { body: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } }
}

/** dashboard_domain.services.notify, used when that module is not ported yet (same rows, same dedup rule). */
async function loadNotify(t: TestApp) {
  const path = '../dashboard_domain/services.js'
  try {
    const mod: any = await import(/* @vite-ignore */ path)
    if (typeof mod.notify === 'function') return null
  } catch { /* not ported yet */ }
  return async (o: { recipient: { uuid: string }; kind: string; title: string; body: string; target_type: string; target_uuid?: string | null; deduplication_key?: string | null }) => {
    const r = await t.run(async () => {
      const { currentDb } = await import('@mrerp/core')
      return currentDb().query(
        `INSERT INTO dashboard_domain_notification (uuid, kind, title, body, target_type, target_uuid, deduplication_key, read_at, created_at, recipient_id)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, NULL, now(), $7) ON CONFLICT (deduplication_key) DO NOTHING RETURNING uuid`,
        [o.kind, o.title, Array.from(o.body).slice(0, 500).join(''), o.target_type, o.target_uuid ?? null, o.deduplication_key ?? null, o.recipient.uuid])
    })
    return r.rows[0] ?? null
  }
}

class Base {
  t!: TestApp
  media!: string
  uid: Record<string, number> = {}
  emp: Record<string, string> = {}
  alpha!: string
  beta!: string
  backoffice!: string
  fund!: string

  async setUp() {
    this.media = mkdtempSync(join(tmpdir(), 'approval-media-'))
    this.t = await erpTestApp([register], { config: { extra: { MRERP_MEDIA_ROOT: this.media } } })
    services._deps.notify = await loadNotify(this.t)
    this.alpha = await makeTeam(this.t.db, { code: 'ALPHA', name: 'Alpha' })
    this.beta = await makeTeam(this.t.db, { code: 'BETA', name: 'Beta' })
    this.backoffice = await makeTeam(this.t.db, { code: 'BACKOFFICE', name: 'BackOffice' })
    // seed_demo accounts.
    await this.make('ceo', 'CEO01', { rank: 'ceo', group: 'People CEO' })
    await this.make('leader', 'LDR01', { rank: 'leader', group: 'People Leader', team: this.alpha })
    await makeLeader(this.t.db, this.alpha, this.emp.leader)
    await this.make('staff', 'STF01', { team: this.alpha })
    await this.make('other', 'OTH01', { team: this.beta })
    // tests.py Base.
    await this.make('tq', 'TQ01') // keeps the fund, holds no position
    await this.make('tl', 'TL01', { job_title: 'Kế toán' }) // Kế toán thanh toán (Đổi thưởng), not in BackOffice
    await this.make('ktt', 'KTT01', { job_title: 'Kế toán' }) // Kế toán trưởng (Đổi thưởng), not in BackOffice
    await this.make('acc', 'KTBO1', { job_title: 'Kế toán', team: this.backoffice }) // Kế toán BackOffice
    await this.make('boss', 'SEP01')
    await this.make('kt', 'KT01') // Trợ lý (duyệt thay CEO)
    await this.make('tq2', 'TQ02')
    await this.make('ngoc', 'NG01', { team: this.alpha })
    await this.make('admin', 'MRE0', { superuser: true })
    for (const [n, p] of [['tl', 'payment_accountant'], ['ktt', 'chief_accountant'], ['kt', 'ceo_assistant'], ['boss', 'director']]) await this.position(n, p)
    this.fund = (await this.t.db.query<{ uuid: string }>(
      `INSERT INTO rewards_domain_fund (uuid, created_at, updated_at, name, amount, note, photo, keeper_id, status, role, scope)
       VALUES (gen_random_uuid(), now(), now(), 'Quỹ nguyên liệu', 100000000, '', 'gift', $1, 'active', 'material', 'requests') RETURNING uuid`, [this.emp.tq])).rows[0].uuid
  }

  tearDown() {
    services._deps.notify = null
    services._set_max_file_size(null)
    rmSync(this.media, { recursive: true, force: true })
  }

  async make(name: string, code: string, o: { team?: string; job_title?: string; rank?: string; group?: string; superuser?: boolean } = {}) {
    this.uid[name] = await makeUser(this.t.db, { username: `${name}.demo`, groups: [o.group ?? 'People Staff'], superuser: o.superuser })
    this.emp[name] = await makeEmployee(this.t.db, { code, userId: this.uid[name], teamId: o.team ?? null, rank: o.rank })
    if (o.job_title) await this.t.db.query('UPDATE people_domain_employee SET job_title = $1 WHERE uuid = $2', [o.job_title, this.emp[name]])
  }

  async position(name: string, pos: string) {
    await this.t.db.query(`INSERT INTO approval_domain_approvalposition (created_at, updated_at, uuid, position, employee_id)
      VALUES (clock_timestamp(), clock_timestamp(), gen_random_uuid(), $1, $2)`, [pos, this.emp[name]])
  }

  async as_(name: string) { await this.t.client.login(this.uid[name]) }

  today(days = 0) { return localDate(new Date(Date.now() + days * 86_400_000)) }

  /** A purchase above every limit: Leader, Sếp duyệt, then the keeper pays. `sign` makes a request for the CEO to sign. */
  async create(who = 'staff', fields: Record<string, unknown> = {}) {
    await this.as_(who)
    const buys = !fields.kind || String(fields.kind).startsWith('buy_')
    const data: Record<string, unknown> = {
      kind: 'buy_material', due_date: this.today(2), content: 'Gia hạn ChatGPT',
      ...(buys ? { amount: 1500000, recipient: this.emp[who], beneficiary: 'company', has_vat: false } : { signer: 'ceo' }), ...fields,
    }
    const files = (data.files as Upload[] | undefined) ?? [png()]
    delete data.files
    const m = multipart(data, files)
    return this.t.client.post(`${BASE}/requests/`, m.body, m.headers)
  }
  sign(who = 'staff', fields: Record<string, unknown> = {}) { return this.create(who, { kind: 'doc_sign', ...fields }) }

  /** The keeper pays exactly what was approved, with a bill of its own. */
  async pay(who: string, uuid: string, paid_amount = 1500000) {
    await this.as_(who)
    const m = multipart({ decision: 'approve', paid_amount }, [{ ...png(), data: Buffer.concat([PNG, Buffer.from(uuid)]) }])
    return this.t.client.post(`${BASE}/requests/${uuid}/decide/`, m.body, m.headers)
  }

  async decide(who: string, uuid: string, decision = 'approve', note = '', extra: Record<string, unknown> = {}) {
    await this.as_(who)
    return this.t.client.post(`${BASE}/requests/${uuid}/decide/`, { decision, note, ...extra })
  }

  async notified(uuid: string, o: { titleStarts?: string; titleContains?: string; code?: string } = {}) {
    const r = await this.t.db.query<{ code: string; title: string }>(
      `SELECT e.employee_code AS code, n.title FROM dashboard_domain_notification n JOIN people_domain_employee e ON e.uuid = n.recipient_id
       WHERE n.target_uuid = $1 AND n.kind = 'approval'`, [uuid])
    return r.rows.filter(x => (!o.titleStarts || x.title.startsWith(o.titleStarts)) && (!o.titleContains || x.title.includes(o.titleContains))
      && (!o.code || x.code === o.code))
  }

  async decisions(uuid: string, where = 'TRUE', params: unknown[] = []) {
    return (await this.t.db.query<{ step: number; action: string; via: string; delegation_day: string | null; code: string | null }>(
      `SELECT d.step, d.action, d.via, d.delegation_day, e.employee_code AS code FROM approval_domain_requestdecision d
       LEFT JOIN people_domain_employee e ON e.uuid = d.actor_id WHERE d.request_id = $1 AND ${where} ORDER BY d.created_at`, [uuid, ...params])).rows
  }

  async audited(action: string) {
    return (await this.t.db.query('SELECT 1 FROM people_domain_auditevent WHERE action = $1', [action])).rows.length > 0
  }

  async count(table: string) {
    return Number((await this.t.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n)
  }
}

describe('approval_domain tests.py', () => {
  const b = new Base()
  beforeEach(async () => { await b.setUp() })
  afterEach(() => b.tearDown())

  describe('FlowTests', () => {
    it('test_full_chain_and_notifications', async () => {
      const response = await b.create()
      expect(response.status, response.text).toBe(201)
      const uuid = response.json.uuid
      expect([response.json.current_step, response.json.title, response.json.code]).toEqual([0, 'Gia hạn ChatGPT', 'YC-0001'])
      // New request reaches the whole chain (ERP bell), but the payer only when it is their turn.
      const notified = new Set((await b.notified(uuid)).map(x => x.code))
      expect([notified.has('LDR01'), notified.has('SEP01'), notified.has('TQ01')]).toEqual([true, true, false])
      for (const [who, step] of [['leader', 1], ['boss', 2]] as const) {
        const r = await b.decide(who, uuid)
        expect([r.status, r.json.current_step], r.text).toEqual([200, step])
      }
      expect((await b.notified(uuid, { code: 'TQ01' })).length).toBeGreaterThan(0)
      const r = await b.pay('tq', uuid)
      expect(r.json.status, r.text).toBe('approved')
      expect(await b.audited('approval.request.created')).toBe(true)
    })

    it('test_evidence_required_and_validated', async () => {
      expect((await b.sign('staff', { files: [] })).status).toBe(400)
      const html: Upload = { name: 'x.pdf', data: Buffer.from('<html>'), type: 'application/pdf' }
      // tests.py expects 400; since user 01/12/2026 (file_storage any_type) such a file is kept as application/octet-stream.
      const kept = await b.sign('staff', { files: [html] })
      expect(kept.status).toBe(201)
      expect(kept.json.files[0].content_type).toBe('application/octet-stream')
      services._set_max_file_size(10)
      expect((await b.sign()).status).toBe(400)
      services._set_max_file_size(null)
      expect(await b.count('approval_domain_officialrequest')).toBe(1)
    })

    it('test_one_decision_per_person_and_round', async () => {
      const uuid = (await b.create()).json.uuid
      expect((await b.decide('leader', uuid, 'reject', 'Thiếu báo giá')).status).toBe(200)
      expect((await b.decide('leader', uuid, 'approve')).status).toBe(409)
      expect((await b.decide('leader', uuid, 'reject')).status).toBe(400) // reason required (validated first)
    })

    it('test_reject_resubmit_returns_to_the_rejecting_step', async () => {
      const uuid = (await b.create()).json.uuid
      await b.decide('leader', uuid)
      expect((await b.decide('boss', uuid, 'reject', 'Báo giá chưa VAT')).json.status).toBe('rejected')
      await b.as_('staff')
      const m = multipart({ note: 'Đã thay báo giá' }, [png('vat.png')])
      const r = await b.t.client.post(`${BASE}/requests/${uuid}/resubmit/`, m.body, m.headers)
      expect([r.status, r.json.round, r.json.current_step, r.json.status], r.text).toEqual([200, 2, 1, 'in_review'])
      expect(r.json.file_count).toBe(2)
      // Sếp duyệt decides again in the new round; the Leader is not asked again.
      expect((await b.decide('boss', uuid)).json.current_step).toBe(2)
      expect((await b.decisions(uuid, "d.step = 0 AND d.action = 'approve'")).length).toBe(1)
    })

    it('test_only_creator_resubmits_or_cancels', async () => {
      const uuid = (await b.create()).json.uuid
      await b.decide('leader', uuid, 'reject', 'Không cần')
      await b.as_('leader')
      const m = multipart({ note: 'x' })
      expect((await b.t.client.post(`${BASE}/requests/${uuid}/resubmit/`, m.body, m.headers)).status).toBe(403)
      expect((await b.t.client.post(`${BASE}/requests/${uuid}/cancel/`, {})).status).toBe(403)
      await b.as_('staff')
      const r = await b.t.client.post(`${BASE}/requests/${uuid}/cancel/`, {})
      expect(r.json.status).toBe('cancelled')
      expect((await b.t.client.post(`${BASE}/requests/${uuid}/cancel/`, {})).status).toBe(409)
    })

    it('test_ceo_delegation_today_only', async () => {
      await b.as_('ceo')
      expect((await b.t.client.post(`${BASE}/settings/delegation/`, { delegate_uuid: b.emp.tq })).status).toBe(200)
      const uuid = (await b.sign()).json.uuid
      const r = await b.decide('tq', uuid)
      expect(r.json.status, r.text).toBe('approved')
      const decision = (await b.decisions(uuid, "d.action = 'approve'"))[0]
      expect([decision.via, decision.delegation_day]).toEqual(['delegation', b.today()])
      // Tomorrow the delegation no longer applies, and the request is not theirs to see.
      const uuid2 = (await b.sign()).json.uuid
      b.t.rt.now = () => new Date(Date.now() + 86_400_000)
      expect((await b.decide('tq', uuid2)).status).toBe(404)
      b.t.rt.now = undefined
    })

    it('test_skips_and_route_errors', async () => {
      const leader = await b.create('leader')
      expect([leader.status, leader.json.current_step], leader.text).toEqual([201, 1])
      const no_team = await b.create('kt') // anyone may create; no Team skips the Leader step
      expect([no_team.status, no_team.json.current_step], no_team.text).toEqual([201, 1])
      const beta = await b.create('other') // Team BETA has no Leader.
      expect([beta.status, beta.json.current_step], beta.text).toEqual([201, 1])
    })

    it('ADR-0182: a Team with no Leader: its Trưởng nhóm takes the Leader step', async () => {
      const team = (await b.t.db.query('SELECT team_id FROM people_domain_employee WHERE uuid = $1', [b.emp.other])).rows[0].team_id
      await b.t.db.query("UPDATE people_domain_employee SET rank = 'captain', team_id = $2 WHERE uuid = $1", [b.emp.ngoc, team])
      const made = await b.create('other')
      expect([made.status, made.json.current_step], made.text).toEqual([201, 0])
      const done = await b.decide('ngoc', made.json.uuid)
      expect([done.status, done.json.current_step], done.text).toEqual([200, 1])
    })

    it('test_ceo_and_admin_requests_skip_leader', async () => {
      for (const [who, step] of [['ceo', 2], ['admin', 1]] as const) {
        const r = await b.create(who, who === 'ceo' ? { fund_uuid: b.fund } : {})
        expect([r.status, r.json.current_step], r.text).toEqual([201, step])
        expect((await b.decisions(r.json.uuid, "d.action = 'skip'")).map(d => d.step)).toEqual(who === 'ceo' ? [0, 1] : [0])
      }
    })

    it('test_assistant_approves_the_ceo_step_and_is_named', async () => {
      const uuid = (await b.sign()).json.uuid
      const r = await b.decide('kt', uuid) // Trợ lý, no delegation needed
      expect(r.json.status, r.text).toBe('approved')
      const d = (await b.decisions(uuid, "d.action = 'approve'"))[0]
      expect([d.via, d.code]).toEqual(['ceo_assistant', 'KT01'])
      expect((await b.decide('ceo', uuid)).status).toBe(409) // already decided
    })

    it('test_accounting_positions_require_the_accountant_job_title', async () => {
      await b.as_('ceo')
      const body: Record<string, any> = { payment_accountant: b.emp.ngoc, chief_accountant: b.emp.ktt, assistants: [] }
      const r = await b.t.client.put(`${BASE}/settings/positions/`, body)
      expect(r.status).toBe(400)
      expect(r.json.errors).toHaveProperty('payment_accountant')
      body.payment_accountant = b.emp.tl
      body.chief_accountant = b.emp.ngoc
      expect((await b.t.client.put(`${BASE}/settings/positions/`, body)).json.errors).toHaveProperty('chief_accountant')
      const candidates = new Set((await b.t.client.get(`${BASE}/settings/positions/`)).json.accountant_candidates.map((p: any) => p.code))
      expect(candidates).toEqual(new Set(['TL01', 'KTT01', 'KTBO1']))
    })

    it('test_missing_position_blocks_sending', async () => {
      await b.t.db.query("DELETE FROM approval_domain_approvalposition WHERE position IN ('director', 'ceo_assistant')")
      const buy = await b.create()
      expect(buy.status).toBe(400)
      expect(buy.json.errors.route).toEqual(['Chưa chọn Sếp duyệt (dòng Chị Hương) trong Cài đặt.'])
      const sign = await b.sign('staff', { signer: 'director' })
      expect([sign.status, sign.json.errors.route]).toEqual([400, ['Chưa chọn Chị Hương trong Cài đặt.']])
      await b.t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE employee_code = 'CEO01'")
      expect((await b.sign()).json.errors.route).toEqual(['Chưa có Anh Quý hoặc Trợ lý.'])
      expect((await b.t.client.get(`${BASE}/form-options/`)).json.missing_by_kind.buy_material).toEqual(buy.json.errors.route)
    })

    it('names the approvers of a signing request, and keeps "Sếp duyệt" on a purchase', async () => {
      const labels = async (fields: Record<string, unknown>) => { const r = await b.create('staff', fields); expect(r.status, r.text).toBe(201); return r.json.step_label }
      for (const kind of ['doc_sign', 'proposal', 'general']) {
        expect(await labels({ kind, signer: 'ceo' }), kind).toBe('Anh Quý duyệt')
        expect(await labels({ kind, signer: 'director' }), kind).toBe('Chị Hương duyệt')
      }
      const buy = await b.create()
      expect((await b.decide('leader', buy.json.uuid)).json.step_label).toBe('Sếp duyệt')
    })

    it('has nothing left of the first flows: kinds, quotes, item groups, resource types', async () => {
      for (const kind of ['purchase', 'payment', 'payment_request', 'payment_approval', 'signature', 'other']) {
        expect((await b.create('staff', { kind, amount: 100000, signer: null })).status, kind).toBe(400)
      }
      const uuid = (await b.create()).json.uuid
      await b.as_('admin')
      for (const path of ['settings/categories/', 'settings/resource-types/', `requests/${uuid}/quotes/`]) {
        expect((await b.t.client.get(`${BASE}/${path}`)).status, path).toBe(404)
        expect((await b.t.client.post(`${BASE}/${path}`, { name: 'X' })).status, path).toBe(404)
      }
    })

    it('pays from a fund of Yêu cầu only', async () => {
      const uuid = (await b.create()).json.uuid
      await b.decide('leader', uuid)
      await b.decide('boss', uuid)
      await b.t.db.query("UPDATE rewards_domain_fund SET scope = 'rewards', role = '' WHERE uuid = $1", [b.fund])
      expect((await b.pay('tq', uuid)).status).toBe(400)
      expect(await b.count('rewards_domain_fundentry')).toBe(0)
      await b.t.db.query("UPDATE rewards_domain_fund SET scope = 'requests', role = 'material' WHERE uuid = $1", [b.fund])
      expect((await b.pay('tq', uuid)).json.status).toBe('approved')
    })

    it('test_whatsapp_failure_never_breaks_the_flow', async () => {
      process.env.MRERP_APPROVAL_WHATSAPP = 'true'
      _set_send(() => { throw new Error('down') })
      try {
        expect((await b.create()).status).toBe(201)
      } finally {
        delete process.env.MRERP_APPROVAL_WHATSAPP
        _set_send(null)
      }
    })
  })

  describe('AuthorizationTests', () => {
    it('test_out_of_scope_requests_and_files_are_404', async () => {
      const created = await b.create()
      const uuid = created.json.uuid, file_uuid = created.json.files[0].uuid
      await b.as_('other')
      expect((await b.t.client.get(`${BASE}/requests/${uuid}/`)).status).toBe(404)
      expect((await b.t.client.get(`${BASE}/files/${file_uuid}/download/`)).status).toBe(404)
      expect((await b.t.client.get(`${BASE}/files/${file_uuid}/preview/`)).status).toBe(404)
      expect((await b.t.client.get(`${BASE}/requests/?scope=all`)).json.count).toBe(0)
      await b.as_('tq') // not at the paying step yet: the list hides it from the payer
      expect((await b.t.client.get(`${BASE}/requests/?scope=all`)).json.count).toBe(0)
      await b.as_('leader')
      const r = await b.t.client.get(`${BASE}/files/${file_uuid}/preview/`)
      expect([r.status, r.headers['content-disposition'], r.headers['cache-control']]).toEqual([200, 'inline', 'private, no-store'])
    })

    it('test_invalid_account_or_employment', async () => {
      const uuid = (await b.create()).json.uuid
      await b.t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [b.uid.leader])
      await b.t.client.login(b.uid.leader)
      expect((await b.t.client.get(`${BASE}/requests/`)).status).toBe(403)
      await b.t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE employee_code = 'STF01'")
      await b.as_('staff')
      expect((await b.t.client.post(`${BASE}/requests/${uuid}/cancel/`, {})).status).toBe(403)
    })

    it('test_archive_only_for_finance_group', async () => {
      await b.create()
      // tl: Kế toán outside BackOffice; ktt: holds Kế toán trưởng, not in BackOffice; tq: keeps a fund.
      for (const [who, expected] of [['staff', 403], ['leader', 403], ['kt', 403], ['tq', 403], ['tl', 403], ['ktt', 403],
        ['ceo', 200], ['boss', 200], ['acc', 200], ['admin', 200]] as const) {
        await b.as_(who)
        expect((await b.t.client.get(`${BASE}/archive/`)).status, who).toBe(expected)
        expect((await b.t.client.get(`${BASE}/archive/zip/`)).status, who).toBe(expected)
        const o = (await b.t.client.get(`${BASE}/form-options/`)).json
        expect(o.can_view_archive, who).toBe(expected === 200)
      }
      // Whoever left sees nothing, an Admin included.
      for (const who of ['ceo', 'boss', 'acc', 'admin']) {
        await b.t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [b.emp[who]])
        await b.as_(who)
        for (const path of ['archive/', 'archive/zip/']) expect((await b.t.client.get(`${BASE}/${path}`)).status, `${who} ${path}`).toBe(403)
      }
    })

    it('opens any request and its files to whoever sees the archive, and to no accountant outside BackOffice', async () => {
      const made = (await b.sign()).json // the creator, their Leader, Anh Quý and Trợ lý are the only ones it is for
      for (const [who, expected] of [['acc', 200], ['boss', 200], ['admin', 200], ['tl', 404], ['ktt', 404], ['tq', 404]] as const) {
        await b.as_(who)
        expect((await b.t.client.get(`${BASE}/requests/${made.uuid}/`)).status, who).toBe(expected)
        expect((await b.t.client.get(`${BASE}/files/${made.files[0].uuid}/download/`)).status, who).toBe(expected)
      }
    })

    // Not in tests.py: date.today() runs under TZ=Asia/Bangkok (Django sets it from TIME_ZONE), so 00:30 on 1 January
    // in Vietnam is already the new year even though it is still 31 December in UTC.
    it('test_archive_default_year_is_the_local_date', async () => {
      await b.as_('acc')
      b.t.rt.now = () => new Date('2026-12-31T17:30:00Z')
      try {
        const r = await b.t.client.get(`${BASE}/archive/`)
        expect(r.status, r.text).toBe(200)
        expect(r.json.summary.years).toEqual([2027])
      } finally { b.t.rt.now = undefined }
    })

    it('test_archive_summary_counts_and_zip', async () => {
      await b.create()
      await b.sign('staff', { content: 'Trình ký hợp đồng' })
      const today = b.today()
      const [year, month] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))]
      await b.as_('acc')
      const r = await b.t.client.get(`${BASE}/archive/?year=${year}&month=${month}`)
      expect(r.status, r.text).toBe(200)
      const kinds = Object.fromEntries(r.json.summary.by_kind.map((k: any) => [k.kind, [k.count, k.amount]]))
      expect(kinds).toMatchObject({ buy_material: [1, 1500000], doc_sign: [1, null], advance: [0, null] })
      expect(Object.keys(kinds)).toHaveLength(8)
      expect(r.json.calendar.reduce((s: number, c: any) => s + c.count, 0)).toBe(2)
      const filtered = await b.t.client.get(`${BASE}/archive/?year=${year}&month=${month}&kind=doc_sign`)
      expect(filtered.json.results.length).toBe(1)
      const z = await b.t.client.request('GET', `${BASE}/archive/zip/?year=${year}&month=${month}`)
      expect(z.status).toBe(200)
      expect(z.headers['content-type']).toBe('application/zip')
      expect(z.headers['content-disposition']).toBe(`attachment; filename="bang-chung-${year}-${String(month).padStart(2, '0')}.zip"`)
      expect(await b.audited('approval.archive.zip_downloaded')).toBe(true)
      expect((await b.t.client.get(`${BASE}/archive/?year=${year}&month=13`)).status).toBe(400)
    })

    it('test_archive_zip_names (zip content)', async () => {
      await b.create()
      await b.create('staff', { files: [png('a.png'), png('a.png')] })
      const handle = await b.t.run(async () => {
        const { authUser, userById } = await import('@mrerp/core')
        const user = await authUser(b.t.db, (await userById(b.t.db, b.uid.acc))!)
        return services.build_zip({ user, requests: { sql: 'SELECT r.uuid FROM approval_domain_officialrequest r', params: [] } })
      })
      const names = Object.keys((await JSZip.loadAsync(handle)).files).sort()
      expect(names).toEqual(['YC-0001/hoa-don.png', 'YC-0002/1-a.png', 'YC-0002/a.png'])
    })

    it('test_settings_ceo_and_admin_only_delegation_ceo_only', async () => {
      const body = { payment_accountant: b.emp.tl, chief_accountant: b.emp.ktt, assistants: [b.emp.ngoc] }
      for (const [who, expected] of [['staff', 403], ['tq', 403], ['ceo', 200], ['admin', 200]] as const) {
        await b.as_(who)
        expect((await b.t.client.put(`${BASE}/settings/positions/`, body)).status, who).toBe(expected)
      }
      const holder = await b.t.db.query<{ code: string }>(`SELECT e.employee_code AS code FROM approval_domain_approvalposition p
        JOIN people_domain_employee e ON e.uuid = p.employee_id WHERE p.position = 'ceo_assistant'`)
      expect(holder.rows.map(x => x.code)).toEqual(['NG01'])
      await b.as_('admin')
      expect((await b.t.client.post(`${BASE}/settings/delegation/`, { delegate_uuid: body.payment_accountant })).status).toBe(403)
      await b.as_('ceo')
      expect((await b.t.client.delete(`${BASE}/settings/delegation/`)).status).toBe(204)
    })

    it('test_todo_scope_and_delegate_can_open_the_request', async () => {
      const uuid = (await b.sign()).json.uuid
      await b.as_('ceo')
      await b.t.client.post(`${BASE}/settings/delegation/`, { delegate_uuid: b.emp.ngoc })
      await b.as_('ngoc')
      const todo = (await b.t.client.get(`${BASE}/requests/?scope=todo`)).json
      expect(todo.results.map((r: any) => r.uuid)).toEqual([uuid])
      expect((await b.t.client.get(`${BASE}/requests/${uuid}/`)).json.can_decide).toBe(true)
    })
  })

  describe('ReminderTests', () => {
    it('test_two_hour_reminders_are_not_duplicated', async () => {
      const uuid = (await b.create()).json.uuid
      await b.t.db.query(`UPDATE approval_domain_officialrequest SET step_started_at = now() - interval '3 days', sent_at = now() - interval '3 days' WHERE uuid = $1`, [uuid])
      await b.t.run(() => emit_reminders_now())
      const first = (await b.notified(uuid, { titleStarts: 'Nhắc duyệt' })).length
      await b.t.run(() => emit_reminders_now())
      expect((await b.notified(uuid, { titleStarts: 'Nhắc duyệt' })).length).toBe(first)
      expect(first).toBe(1)
      expect((await b.notified(uuid, { titleContains: 'quá 8 giờ', code: 'CEO01' })).length).toBeGreaterThan(0)
    })
  })
})
