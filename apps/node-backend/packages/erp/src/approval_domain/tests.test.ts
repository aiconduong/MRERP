// Port of approval_domain/tests.py (FlowTests, AuthorizationTests, ReminderTests) and test_payment_handlers.py
// (PaymentHandlerTests), through the HTTP API like the Python suite. Both files live here because they share the
// Base fixtures (vitest would run an imported test file's suites twice).
//
// The prod tests.py is partly stale against the prod services.py (ADR-0100 made payment_request/payment_approval
// non-creatable; ADR-0110 replaced the "route" error by the stand-in picker; 19/11/2026 lets one person decide two
// steps). Those tests use kind "other" (same legacy route) or the prod error key, each change is commented, and the
// tests that cannot hold against prod are it.skip (see TODO-PORT.md). Python's test_working_minutes_* is ported in
// worktime.test.ts.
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

  async setUp() {
    this.media = mkdtempSync(join(tmpdir(), 'approval-media-'))
    this.t = await erpTestApp([register], { config: { extra: { MRERP_MEDIA_ROOT: this.media } } })
    services._deps.notify = await loadNotify(this.t)
    this.alpha = await makeTeam(this.t.db, { code: 'ALPHA', name: 'Alpha' })
    this.beta = await makeTeam(this.t.db, { code: 'BETA', name: 'Beta' })
    // seed_demo accounts.
    await this.make('ceo', 'CEO01', { rank: 'ceo', group: 'People CEO' })
    await this.make('leader', 'LDR01', { rank: 'leader', group: 'People Leader', team: this.alpha })
    await makeLeader(this.t.db, this.alpha, this.emp.leader)
    await this.make('staff', 'STF01', { team: this.alpha })
    await this.make('other', 'OTH01', { team: this.beta })
    // tests.py Base.
    await this.make('tq', 'TQ01')
    await this.make('tl', 'TL01', { job_title: 'Kế toán' }) // Kế toán thanh toán
    await this.make('ktt', 'KTT01', { job_title: 'Kế toán' }) // Kế toán trưởng
    await this.make('kt', 'KT01') // Trợ lý (duyệt thay CEO)
    await this.make('tq2', 'TQ02')
    await this.make('ngoc', 'NG01', { team: this.alpha })
    await this.make('admin', 'MRE0', { superuser: true })
    for (const [n, p] of [['tq', 'treasurer'], ['tl', 'payment_accountant'], ['ktt', 'chief_accountant'], ['kt', 'ceo_assistant']]) await this.position(n, p)
    services._deps.allow_retired = true
  }

  tearDown() {
    services._deps.notify = null
    services._deps.allow_retired = false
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

  /** Python Base.create; kind "other" instead of the no longer creatable "payment_request" (same legacy route). */
  async create(who = 'staff', fields: Record<string, unknown> = {}) {
    await this.as_(who)
    const data: Record<string, unknown> = {
      kind: 'other', group: 'resource', resource_type: 'chatgpt', quantity: 3, amount: 1500000,
      due_date: this.today(2), level: 'high', content: 'Gia hạn ChatGPT', ...fields,
    }
    const files = (data.files as Upload[] | undefined) ?? [png()]
    delete data.files
    const m = multipart(data, files)
    return this.t.client.post(`${BASE}/requests/`, m.body, m.headers)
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
      // tests.py expects "ChatGPT × 3" for the old payment_request; a kind "other" request is titled by its content.
      expect([response.json.current_step, response.json.title, response.json.code]).toEqual([0, 'Gia hạn ChatGPT', 'YC-0001'])
      // New request reaches the whole chain (ERP bell).
      const notified = new Set((await b.notified(uuid)).map(x => x.code))
      for (const code of ['LDR01', 'TQ01', 'TL01', 'CEO01', 'KTT01']) expect(notified.has(code), code).toBe(true)
      for (const [who, step] of [['leader', 1], ['tq', 2], ['ceo', 3]] as const) {
        const r = await b.decide(who, uuid)
        expect([r.status, r.json.current_step], r.text).toEqual([200, step])
      }
      const r = await b.decide('ktt', uuid)
      expect(r.json.status).toBe('approved')
      expect(await b.audited('approval.request.created')).toBe(true)
    })

    // Stale in prod: payment_approval / payment_request are not creatable since ADR-0100 (_validate_fields -> 400 "kind").
    it.skip('test_payment_approval_needs_only_amount_and_evidence', async () => {
      const r = await b.create('staff', { kind: 'payment_approval', group: 'need', resource_type: null, quantity: null, amount: 350000, due_date: null, level: null, content: '' })
      expect(r.status).toBe(201)
      expect(r.json.due_date).toBeNull()
      const bad = await b.create('staff', { kind: 'payment_request', group: 'need', resource_type: null, quantity: null, due_date: null, content: '' })
      expect(bad.status).toBe(400)
      expect(bad.json.errors).toHaveProperty('due_date')
    })

    it('test_evidence_required_and_validated', async () => {
      expect((await b.create('staff', { files: [] })).status).toBe(400)
      const html: Upload = { name: 'x.pdf', data: Buffer.from('<html>'), type: 'application/pdf' }
      // tests.py expects 400; since user 01/12/2026 (file_storage any_type) such a file is kept as application/octet-stream.
      const kept = await b.create('staff', { files: [html] })
      expect(kept.status).toBe(201)
      expect(kept.json.files[0].content_type).toBe('application/octet-stream')
      services._set_max_file_size(10)
      expect((await b.create()).status).toBe(400)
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
      expect((await b.decide('tq', uuid, 'reject', 'Báo giá chưa VAT')).json.status).toBe('rejected')
      await b.as_('staff')
      const m = multipart({ note: 'Đã thay báo giá' }, [png('vat.png')])
      const r = await b.t.client.post(`${BASE}/requests/${uuid}/resubmit/`, m.body, m.headers)
      expect([r.status, r.json.round, r.json.current_step, r.json.status], r.text).toEqual([200, 2, 1, 'in_review'])
      expect(r.json.file_count).toBe(2)
      // The treasurer decides again in the new round; the Leader is not asked again.
      expect((await b.decide('tq', uuid)).json.current_step).toBe(2)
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

    it('test_assistant_substitutes_treasurer', async () => {
      const uuid = (await b.create()).json.uuid
      await b.decide('leader', uuid)
      const r = await b.decide('tl', uuid)
      expect(r.json.current_step).toBe(2)
      expect((await b.decisions(uuid, 'd.step = 1'))[0].via).toBe('assistant')
      // The treasurer can no longer decide that step.
      expect((await b.decide('tq', uuid)).status).toBe(403)
    })

    it('test_ceo_delegation_today_only_and_no_two_steps', async () => {
      await b.as_('ceo')
      expect((await b.t.client.post(`${BASE}/settings/delegation/`, { delegate_uuid: b.emp.tq })).status).toBe(200)
      const uuid = (await b.create()).json.uuid
      await b.decide('leader', uuid)
      // Treasurer holds today's delegation, so the treasurer step goes to the assistant.
      expect((await b.decide('tq', uuid)).status).toBe(403)
      await b.decide('tl', uuid)
      const r = await b.decide('tq', uuid)
      expect(r.json.current_step).toBe(3)
      const decision = (await b.decisions(uuid, 'd.step = 2'))[0]
      expect([decision.via, decision.delegation_day]).toEqual(['delegation', b.today()])
      // Tomorrow the delegation no longer applies.
      const uuid2 = (await b.create()).json.uuid
      await b.decide('leader', uuid2)
      await b.decide('tl', uuid2)
      b.t.rt.now = () => new Date(Date.now() + 86_400_000)
      expect((await b.decide('tq', uuid2)).status).toBe(403)
      b.t.rt.now = undefined
    })

    // Stale in prod: user-confirmed 19/11/2026 (access.step_actor_ids) lets someone decide two steps, so the
    // payment accountant who checked the treasurer step may decide the CEO step as today's delegate (200, not 403).
    it.skip('test_nobody_approves_two_steps', async () => {
      const uuid = (await b.create()).json.uuid
      await b.decide('leader', uuid)
      await b.decide('tl', uuid)
      await b.as_('ceo')
      await b.t.client.post(`${BASE}/settings/delegation/`, { delegate_uuid: b.emp.tl })
      expect((await b.decide('tl', uuid)).status).toBe(403)
      expect((await b.decide('ceo', uuid)).status).toBe(200)
    })

    it('test_skips_and_route_errors', async () => {
      const leader = await b.create('leader')
      expect([leader.status, leader.json.current_step], leader.text).toEqual([201, 1])
      const no_team = await b.create('kt') // anyone may create; no Team skips the Leader step
      expect([no_team.status, no_team.json.current_step], no_team.text).toEqual([201, 1])
      const beta = await b.create('other') // Team BETA has no Leader.
      expect(beta.status).toBe(400)
      // tests.py expects errors["route"]; since ADR-0110 the creator is asked to pick a stand-in instead.
      expect(beta.json.errors).toHaveProperty('stand_in')
      expect(beta.json.errors.stand_in[0]).toContain('Leader xác nhận')
    })

    it('ADR-0182: a Team with no Leader: its Trưởng nhóm takes the Leader step', async () => {
      const team = (await b.t.db.query('SELECT team_id FROM people_domain_employee WHERE uuid = $1', [b.emp.other])).rows[0].team_id
      await b.t.db.query("UPDATE people_domain_employee SET rank = 'captain', team_id = $2 WHERE uuid = $1", [b.emp.ngoc, team])
      const made = await b.create('other')
      expect([made.status, made.json.current_step], made.text).toEqual([201, 0])
      const done = await b.decide('ngoc', made.json.uuid)
      expect([done.status, done.json.current_step], done.text).toEqual([200, 1])
    })

    it('test_ceo_and_admin_requests_skip_leader_and_ceo', async () => {
      for (const who of ['ceo', 'admin']) {
        const uuid = (await b.create(who)).json.uuid
        expect((await b.decide('tq', uuid)).json.current_step, who).toBe(3) // step 2 (CEO) skipped
        const skipped = new Set((await b.decisions(uuid, "d.action = 'skip'")).map(d => d.step))
        expect(skipped).toEqual(new Set([0, 2]))
      }
    })

    it('test_assistant_approves_the_ceo_step_and_is_named', async () => {
      const uuid = (await b.create()).json.uuid
      await b.decide('leader', uuid)
      await b.decide('tq', uuid)
      const r = await b.decide('kt', uuid) // Trợ lý, no delegation needed
      expect(r.json.current_step).toBe(3)
      const d = (await b.decisions(uuid, 'd.step = 2'))[0]
      expect([d.via, d.code]).toEqual(['ceo_assistant', 'KT01'])
      expect((await b.decide('ceo', uuid)).status).toBe(403) // the CEO step is already decided
    })

    it('test_two_treasurers_either_can_check', async () => {
      await b.as_('ceo')
      const body: Record<string, any> = {
        treasurers: [b.emp.tq, b.emp.tq2], payment_accountant: b.emp.tl, chief_accountant: b.emp.ktt, assistants: [],
      }
      expect((await b.t.client.put(`${BASE}/settings/positions/`, body)).status).toBe(200)
      const uuid = (await b.create()).json.uuid
      await b.decide('leader', uuid)
      expect((await b.decide('tq2', uuid)).json.current_step).toBe(2)
      body.treasurers.push(b.emp.ngoc)
      await b.as_('ceo')
      expect((await b.t.client.put(`${BASE}/settings/positions/`, body)).status).toBe(400)
    })

    it('test_accounting_positions_require_the_accountant_job_title', async () => {
      await b.as_('ceo')
      const body: Record<string, any> = { treasurers: [b.emp.tq], payment_accountant: b.emp.ngoc, chief_accountant: b.emp.ktt, assistants: [] }
      const r = await b.t.client.put(`${BASE}/settings/positions/`, body)
      expect(r.status).toBe(400)
      expect(r.json.errors).toHaveProperty('payment_accountant')
      body.payment_accountant = b.emp.tl
      body.chief_accountant = b.emp.ngoc
      expect((await b.t.client.put(`${BASE}/settings/positions/`, body)).json.errors).toHaveProperty('chief_accountant')
      const candidates = new Set((await b.t.client.get(`${BASE}/settings/positions/`)).json.accountant_candidates.map((p: any) => p.code))
      expect(candidates).toEqual(new Set(['TL01', 'KTT01']))
    })

    it('test_treasurer_creator_is_checked_by_the_assistant', async () => {
      await b.t.db.query("UPDATE people_domain_employee SET team_id = $1 WHERE employee_code = 'TQ01'", [b.alpha])
      const uuid = (await b.create('tq')).json.uuid
      await b.decide('leader', uuid)
      expect((await b.decide('tq', uuid)).status).toBe(403)
      expect((await b.decide('tl', uuid)).status).toBe(200)
    })

    it('test_missing_position_blocks_sending', async () => {
      await b.t.db.query("DELETE FROM approval_domain_approvalposition WHERE position = 'chief_accountant'")
      const r = await b.create()
      expect(r.status).toBe(400)
      // tests.py reads errors["route"]; since ADR-0110 the missing step is named in errors["stand_in"].
      expect(r.json.errors.stand_in.some((m: string) => m.includes('Kế toán trưởng'))).toBe(true)
      await b.as_('staff')
      expect((await b.t.client.get(`${BASE}/form-options/`)).json.missing.length).toBeGreaterThan(0)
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
      await b.as_('tq') // not reached the treasurer step yet: list hides it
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
      for (const [who, expected] of [['staff', 403], ['leader', 403], ['kt', 403], ['tq', 200], ['tl', 200], ['ktt', 200], ['ceo', 200], ['admin', 200]] as const) {
        await b.as_(who)
        expect((await b.t.client.get(`${BASE}/archive/`)).status, who).toBe(expected)
        const z = await b.t.client.get(`${BASE}/archive/zip/`)
        expect(z.status, who).toBe(expected === 200 ? 200 : 403)
      }
    })

    // Not in tests.py: date.today() runs under TZ=Asia/Bangkok (Django sets it from TIME_ZONE), so 00:30 on 1 January
    // in Vietnam is already the new year even though it is still 31 December in UTC.
    it('test_archive_default_year_is_the_local_date', async () => {
      await b.as_('ktt')
      b.t.rt.now = () => new Date('2026-12-31T17:30:00Z')
      try {
        const r = await b.t.client.get(`${BASE}/archive/`)
        expect(r.status, r.text).toBe(200)
        expect(r.json.summary.years).toEqual([2027])
      } finally { b.t.rt.now = undefined }
    })

    // tests.py sums payment_request / payment_approval amounts, which are not creatable any more (ADR-0100); the
    // same checks run on kinds "other" and "signature" (no amount, no resource group).
    it('test_archive_summary_counts_and_zip', async () => {
      await b.create()
      await b.create('staff', { kind: 'signature', group: 'need', resource_type: null, quantity: null, amount: null, content: 'Trình ký hợp đồng' })
      const today = b.today()
      const [year, month] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))]
      await b.as_('ktt')
      const r = await b.t.client.get(`${BASE}/archive/?year=${year}&month=${month}`)
      expect(r.status, r.text).toBe(200)
      const kinds = Object.fromEntries(r.json.summary.by_kind.map((k: any) => [k.kind, [k.count, k.amount]]))
      expect(kinds.other).toEqual([1, null])
      expect(kinds.signature).toEqual([1, null])
      expect(kinds.payment_request).toEqual([0, null])
      expect(r.json.summary.resources).toEqual([])
      expect(r.json.calendar.reduce((s: number, c: any) => s + c.count, 0)).toBe(2)
      const filtered = await b.t.client.get(`${BASE}/archive/?year=${year}&month=${month}&kind=signature`)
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
        const user = await authUser(b.t.db, (await userById(b.t.db, b.uid.ktt))!)
        return services.build_zip({ user, requests: { sql: 'SELECT r.uuid FROM approval_domain_officialrequest r', params: [] } })
      })
      const names = Object.keys((await JSZip.loadAsync(handle)).files).sort()
      expect(names).toEqual(['YC-0001/hoa-don.png', 'YC-0002/1-a.png', 'YC-0002/a.png'])
    })

    it('test_settings_ceo_and_admin_only_delegation_ceo_only', async () => {
      const body = { treasurers: [b.emp.ngoc], payment_accountant: b.emp.tl, chief_accountant: b.emp.ktt, assistants: [b.emp.kt] }
      for (const [who, expected] of [['staff', 403], ['tq', 403], ['ceo', 200], ['admin', 200]] as const) {
        await b.as_(who)
        expect((await b.t.client.put(`${BASE}/settings/positions/`, body)).status, who).toBe(expected)
      }
      const holder = await b.t.db.query<{ code: string }>(`SELECT e.employee_code AS code FROM approval_domain_approvalposition p
        JOIN people_domain_employee e ON e.uuid = p.employee_id WHERE p.position = 'treasurer'`)
      expect(holder.rows.map(x => x.code)).toEqual(['NG01'])
      await b.as_('admin')
      expect((await b.t.client.post(`${BASE}/settings/delegation/`, { delegate_uuid: body.payment_accountant })).status).toBe(403)
      expect((await b.t.client.post(`${BASE}/settings/resource-types/`, { name: 'MiniMax' })).status).toBe(201)
      await b.as_('staff')
      expect((await b.t.client.post(`${BASE}/settings/resource-types/`, { name: 'X' })).status).toBe(403)
      await b.as_('ceo')
      expect((await b.t.client.delete(`${BASE}/settings/delegation/`)).status).toBe(204)
    })

    it('test_todo_scope_and_delegate_can_open_the_request', async () => {
      const uuid = (await b.create()).json.uuid
      await b.decide('leader', uuid)
      await b.decide('tq', uuid)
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

// ---------------------------------------------------------------- test_payment_handlers.py
// PaymentHandlerTests extends tests.PurchasePaymentTests, which the deployed tests.py no longer has; its fixtures
// are rebuilt here: a Trưởng bộ phận mua (TPM01), a Kế toán tổng hợp (KTTH01) and a spare working person (HOA01).
describe('approval_domain test_payment_handlers.py', () => {
  const b = new Base()
  beforeEach(async () => {
    await b.setUp()
    await b.make('tpm', 'TPM01')
    await b.make('ktth', 'KTTH01', { job_title: 'Kế toán' })
    await b.make('hoa', 'HOA01')
    await b.position('tpm', 'purchase_head')
    await b.position('ktth', 'general_accountant')
  })
  afterEach(() => b.tearDown())

  const pk = (name: string) => b.emp[name]

  async function pay(who = 'staff', handlers: unknown = undefined) {
    await b.as_(who)
    const data: Record<string, unknown> = { kind: 'payment', amount: 1500000, due_date: b.today(1), level: 'high', content: 'Thanh toán mực in' }
    if (handlers !== undefined) data.handlers = JSON.stringify(handlers)
    const m = multipart(data, [png()])
    return b.t.client.post(`${BASE}/requests/`, m.body, m.headers)
  }

  async function rows(who = 'staff') {
    await b.as_(who)
    const r = await b.t.client.get(`${BASE}/form-options/`)
    expect(r.status, r.text).toBe(200)
    return Object.fromEntries(r.json.payment_rows.map((row: any) => [row.row, row])) as Record<string, any>
  }

  const act = (who: string, uuid: string, extra: Record<string, unknown> = {}) => b.decide(who, uuid, 'approve', '', extra)

  async function stand_ins(uuid?: string) {
    return (await b.t.db.query<{ key: string; code: string }>(
      `SELECT s.key, e.employee_code AS code FROM approval_domain_requeststandin s JOIN people_domain_employee e ON e.uuid = s.employee_id
       WHERE ($1::uuid IS NULL OR s.request_id = $1)`, [uuid ?? null])).rows
  }

  it('test_form_shows_every_position_as_in_settings_except_leader_and_ceo', async () => {
    const r = await rows()
    expect(Object.keys(r)).toEqual(['purchase_head', 'payment_acc', 'general_acc', 'chief', 'assistant', 'cashier'])
    expect(r.purchase_head.people.map((p: any) => p.code)).toEqual(['TPM01'])
    expect(r.chief.people.map((p: any) => p.code)).toEqual(['KTT01'])
    expect(r.cashier.people.map((p: any) => p.code)).toEqual(['TQ01'])
    expect([r.assistant.most, r.cashier.most, r.chief.most]).toEqual([5, 2, 1])
  })

  it('test_picked_people_handle_their_positions_of_this_request_only', async () => {
    const r = await pay('staff', { purchase_head: [pk('hoa')], cashier: [pk('tq'), pk('tq2')], chief: [pk('tl')], payment_acc: [pk('tl')] })
    expect(r.status, r.text).toBe(201)
    const uuid = r.json.uuid
    const picked = (await stand_ins(uuid)).map(s => [s.key, s.code]).sort((a, c) => (a.join() < c.join() ? -1 : 1))
    expect(picked).toEqual([['cashier', 'TQ01'], ['cashier', 'TQ02'], ['chief', 'TL01'], ['lock', 'TL01'], ['purchase_head', 'HOA01']])
    expect((await act('leader', uuid)).status).toBe(200)
    expect([403, 404]).toContain((await act('tpm', uuid)).status) // Trưởng bộ phận mua of Cài đặt is not on this request
    expect((await act('hoa', uuid)).status).toBe(200)
    expect((await act('tl', uuid)).status).toBe(200) // payment accountant: same as Cài đặt
    expect((await act('ktth', uuid)).status).toBe(200)
    expect((await act('tl', uuid)).status).toBe(200) // picked for Kế toán trưởng
    expect((await act('kt', uuid)).status).toBe(200)
    expect((await act('ceo', uuid)).status).toBe(200)
    expect((await act('tq2', uuid, { voucher_no: 'PC-01' })).status).toBe(200) // either picked Thủ quỹ
    let item = (await b.t.db.query('SELECT status, current_step FROM approval_domain_officialrequest WHERE uuid = $1', [uuid])).rows[0]
    expect(item.current_step).toBe(8) // current_key == "lock"
    expect((await act('tl', uuid, { confirm_lock: true })).status).toBe(200)
    item = (await b.t.db.query('SELECT status FROM approval_domain_officialrequest WHERE uuid = $1', [uuid])).rows[0]
    expect(item.status).toBe('approved')
    // A later request with no picks follows Cài đặt again.
    const other = await pay()
    expect(other.status, other.text).toBe(201)
    expect((await stand_ins(other.json.uuid)).length).toBe(0)
  })

  it('test_keeping_the_settings_people_stores_nothing', async () => {
    const r0 = await rows()
    const same = Object.fromEntries(Object.entries(r0).map(([row, r]) => [row, r.people.map((p: any) => p.uuid)]))
    const r = await pay('staff', same)
    expect(r.status, r.text).toBe(201)
    expect((await stand_ins()).length).toBe(0)
  })

  it('test_bad_picks_are_refused', async () => {
    const cases = [
      { cashier: [pk('staff')] }, // the creator
      { chief: [pk('tq'), pk('tq2')] }, // one person only
      { cashier: [pk('tq'), pk('tq2'), pk('hoa')] }, // two Thủ quỹ at most
      { ceo: [pk('hoa')] }, // CEO is fixed
      { leader: [pk('hoa')] }, // the creator's Leader decides
      { chief: ['not-a-uuid'] },
    ]
    for (const handlers of cases) expect((await pay('staff', handlers)).status, JSON.stringify(handlers)).toBe(400)
    expect(await b.count('approval_domain_officialrequest')).toBe(0)
  })

  it('test_a_leader_creating_skips_the_leader_and_a_team_without_leader_picks_one', async () => {
    const r = await pay('leader', {})
    expect(r.status, r.text).toBe(201)
    const step = (await b.t.db.query('SELECT current_step FROM approval_domain_officialrequest WHERE uuid = $1', [r.json.uuid])).rows[0].current_step
    expect(step).not.toBe(0) // current_key != "leader"
    expect(await rows('other')).toHaveProperty('leader') // Team Beta has no Leader
    const refused = await pay('other', {})
    expect(refused.status).toBe(400)
    expect(refused.text).toContain('Leader')
    const ok = await pay('other', { leader: [pk('hoa')] })
    expect(ok.status, ok.text).toBe(201)
    expect((await act('hoa', ok.json.uuid)).status).toBe(200)
  })

  it('test_an_empty_position_must_be_filled', async () => {
    await b.t.db.query("DELETE FROM approval_domain_approvalposition WHERE position = 'general_accountant'")
    expect((await rows()).general_acc.people).toEqual([])
    const refused = await pay('staff', {})
    expect(refused.status).toBe(400)
    expect(refused.text).toContain('Kế toán tổng hợp')
    expect((await pay('staff', { general_acc: [pk('hoa')] })).status).toBe(201)
  })
})
