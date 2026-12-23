// ADR-0187: new request kinds, amount limits, hr_buyer position, hr_pay paid_amount + bill, and notifications.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { localDate } from '@mrerp/core'
import { type TestApp, erpTestApp, makeEmployee, makeLeader, makeTeam, makeUser } from '../platform/testing.js'
import * as services from './services.js'
import { register } from './urls.js'

const BASE = '/api/v1/approvals'
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)])
const png = (name = 'bill.png') => ({ name, data: PNG, type: 'image/png' })

function multipart(fields: Record<string, unknown>, files: { name: string; data: Buffer; type: string }[] = []) {
  const b = 'BoUnDaRyNewKinds', parts: Buffer[] = []
  for (const [k, v] of Object.entries(fields)) {
    if (v !== null && v !== undefined) parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${String(v)}\r\n`))
  }
  for (const f of files) {
    parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="files"; filename="${f.name}"\r\nContent-Type: ${f.type}\r\n\r\n`), f.data, Buffer.from('\r\n'))
  }
  parts.push(Buffer.from(`--${b}--\r\n`))
  return [Buffer.concat(parts), { 'content-type': `multipart/form-data; boundary=${b}` }] as const
}

describe('Request kinds and limits (ADR-0187)', () => {
  let t: TestApp, media: string, alpha: string, bo: string, noLead: string
  const uid: Record<string, number> = {}, emp: Record<string, string> = {}

  const as_ = (who: string) => t.client.login(uid[who])
  const due = () => localDate(new Date(Date.now() + 2 * 86_400_000))
  const create = async (who: string, fields: Record<string, unknown>, files = [png()]) => {
    await as_(who)
    return t.client.post(`${BASE}/requests/`, ...multipart({ due_date: due(), level: 'low', content: 'Test yêu cầu', ...fields }, files))
  }
  const decide = async (who: string, uuid: string, decision: string, note = '', extra: Record<string, unknown> = {}, files: { name: string; data: Buffer; type: string }[] = []) => {
    await as_(who)
    if (files.length || extra.paid_amount != null) {
      return t.client.post(`${BASE}/requests/${uuid}/decide/`, ...multipart({ decision, note, ...extra }, files))
    }
    return t.client.post(`${BASE}/requests/${uuid}/decide/`, { decision, note, ...extra })
  }

  beforeEach(async () => {
    media = mkdtempSync(join(tmpdir(), 'req-kinds-'))
    t = await erpTestApp([register], { config: { extra: { MRERP_MEDIA_ROOT: media } } })
    services._deps.notify = async o => {
      const { currentDb } = await import('@mrerp/core')
      return (await currentDb().query(
        `INSERT INTO dashboard_domain_notification (uuid, kind, title, body, target_type, target_uuid, deduplication_key, read_at, created_at, recipient_id)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, NULL, now(), $7) ON CONFLICT (deduplication_key) DO NOTHING RETURNING uuid`,
        [o.kind, o.title, o.body, o.target_type, o.target_uuid ?? null, o.deduplication_key ?? null, o.recipient.uuid])).rows[0] ?? null
    }
    alpha = await makeTeam(t.db, { code: 'ALPHA', name: 'Alpha' })
    bo = await makeTeam(t.db, { code: 'BACKOFFICE', name: 'BackOffice' })
    noLead = await makeTeam(t.db, { code: 'NOLEAD', name: 'NoLead' })

    const make = async (key: string, code: string, o: { team?: string | null; rank?: string; group?: string; title?: string } = {}) => {
      uid[key] = await makeUser(t.db, { username: `${key}.demo`, groups: [o.group ?? 'People Staff'] })
      emp[key] = await makeEmployee(t.db, { code, userId: uid[key], teamId: o.team ?? null, rank: o.rank })
      if (o.title) await t.db.query('UPDATE people_domain_employee SET job_title = $1 WHERE uuid = $2', [o.title, emp[key]])
    }
    await make('ceo', 'CEO01', { rank: 'ceo', group: 'People CEO' })
    await make('boss', 'SEP01', { team: bo })
    await make('hr_buyer', 'HCNS01', { team: bo, title: 'HCNS' })
    await make('acc_bo', 'KT01', { team: bo, title: 'Kế toán' })
    await make('leader', 'LD01', { team: alpha, group: 'People Leader' })
    await make('staff', 'NV01', { team: alpha })
    await make('nolead_staff', 'NV02', { team: noLead })
    await make('other', 'NV03', { team: bo })
    await makeLeader(t.db, alpha, emp.leader)

    for (const [who, pos] of [['boss', 'director'], ['hr_buyer', 'hr_buyer']] as const) {
      await t.db.query(
        `INSERT INTO approval_domain_approvalposition (created_at, updated_at, uuid, position, employee_id)
         VALUES (clock_timestamp(), clock_timestamp(), gen_random_uuid(), $1, $2)`,
        [pos, emp[who]],
      )
    }
  })

  afterEach(() => {
    services._deps.notify = null
    services._deps.allow_retired = false
    rmSync(media, { recursive: true, force: true })
  })

  it('routes buy_digital/buy_hard, buy_device, buy_admin, and internal kinds through exact steps and enforces permissions (AC 1, 4)', async () => {
    // buy_digital > 500k: leader -> boss -> hr_pay
    const r1 = await create('staff', { kind: 'buy_digital', amount: 600_000 })
    expect(r1.status, r1.text).toBe(201)
    expect(r1.json.step_key).toBe('leader')
    expect((await decide('other', r1.json.uuid, 'approve')).status).toBe(404)
    expect((await decide('boss', r1.json.uuid, 'approve')).status).toBe(403)
    expect((await decide('leader', r1.json.uuid, 'approve')).json.step_key).toBe('boss')
    expect((await decide('ceo', r1.json.uuid, 'approve')).status).toBe(403)
    expect((await decide('boss', r1.json.uuid, 'approve')).json.step_key).toBe('hr_pay')
    const done1 = await decide('hr_buyer', r1.json.uuid, 'approve', 'Đã CK', { paid_amount: 550_000 }, [png('ck.png')])
    expect(done1.status, done1.text).toBe(200)
    expect(done1.json.status).toBe('approved')
    expect(done1.json.status_label).toBe('Đã hoàn tất')
    expect(done1.json.paid_amount).toBe(550_000)
    expect(done1.json.files.some((f: any) => f.is_bill)).toBe(true)

    // buy_device > 500k: hr_check -> boss -> hr_pay (optional initial files)
    const r2 = await create('staff', { kind: 'buy_device', amount: 600_000 }, [])
    expect(r2.status).toBe(201)
    expect(r2.json.step_key).toBe('hr_check')
    expect((await decide('leader', r2.json.uuid, 'approve')).status).toBe(403)
    expect((await decide('hr_buyer', r2.json.uuid, 'approve')).json.step_key).toBe('boss')
    expect((await decide('boss', r2.json.uuid, 'approve')).json.step_key).toBe('hr_pay')

    // buy_admin: only HR or hr_buyer can create (AC 4)
    expect((await create('staff', { kind: 'buy_admin', amount: 400_000 }, [])).status).toBe(403)
    const admin500 = await create('hr_buyer', { kind: 'buy_admin', amount: 500_000 }, [])
    expect(admin500.status).toBe(201)
    expect(admin500.json.status).toBe('approved')
    const admin501 = await create('hr_buyer', { kind: 'buy_admin', amount: 500_001 }, [])
    expect(admin501.status).toBe(201)
    expect(admin501.json.status).toBe('in_review')
    expect(admin501.json.step_key).toBe('boss')

    // internal (doc_sign requires file; proposal/general optional; amount ignored -> null): ceo -> boss
    expect((await create('staff', { kind: 'doc_sign' }, [])).status).toBe(400)
    const r3 = await create('staff', { kind: 'doc_sign', amount: 999_999 }, [png('vb.pdf')])
    expect(r3.status).toBe(201)
    expect(r3.json.amount).toBeNull()
    expect(r3.json.step_key).toBe('ceo')
    expect((await decide('ceo', r3.json.uuid, 'approve')).json.step_key).toBe('boss')
    expect((await decide('boss', r3.json.uuid, 'approve')).json.status).toBe('approved')
  })

  it('applies amount limits for staff, leader, no-leader team, and device (AC 2, 3)', async () => {
    // Staff: 500k skips boss, 500.001 goes to boss
    const s500 = await create('staff', { kind: 'buy_hard', amount: 500_000 })
    expect(s500.status).toBe(201)
    const afterLeader = (await decide('leader', s500.json.uuid, 'approve')).json
    expect(afterLeader.step_key).toBe('hr_pay')

    const s501 = await create('staff', { kind: 'buy_hard', amount: 500_001 })
    expect((await decide('leader', s501.json.uuid, 'approve')).json.step_key).toBe('boss')

    // Leader: buy_digital 800k goes straight to hr_pay (AC 3); 1M skips boss; 1,000,001 goes to boss; buy_device 600k goes to boss
    const l800 = await create('leader', { kind: 'buy_digital', amount: 800_000 })
    expect(l800.status).toBe(201)
    expect(l800.json.step_key).toBe('hr_pay')

    const l1m = await create('leader', { kind: 'buy_hard', amount: 1_000_000 })
    expect(l1m.json.step_key).toBe('hr_pay')

    const l1m1 = await create('leader', { kind: 'buy_hard', amount: 1_000_001 })
    expect(l1m1.json.step_key).toBe('boss')

    const lDev600 = await create('leader', { kind: 'buy_device', amount: 600_000 }, [])
    expect((await decide('hr_buyer', lDev600.json.uuid, 'approve')).json.step_key).toBe('boss')

    // Team without leader: limit = 0, skips leader, always goes to boss
    const nl = await create('nolead_staff', { kind: 'buy_digital', amount: 100_000 })
    expect(nl.status).toBe(201)
    expect(nl.json.step_key).toBe('boss')
  })

  it('allows hr_buyer creator to complete hr_pay themselves but not hr_check or other steps (AC 5)', async () => {
    const r = await create('hr_buyer', { kind: 'buy_device', amount: 600_000 }, [])
    expect(r.status).toBe(201)
    // hr_check is skipped because creator holds hr_buyer -> goes to boss
    expect(r.json.step_key).toBe('boss')
    expect((await decide('hr_buyer', r.json.uuid, 'approve')).status).toBe(403)
    expect((await decide('boss', r.json.uuid, 'approve')).json.step_key).toBe('hr_pay')
    const done = await decide('hr_buyer', r.json.uuid, 'approve', '', { paid_amount: 600_000 }, [png()])
    expect(done.status).toBe(200)
    expect(done.json.status).toBe('approved')
  })

  it('blocks missing director/hr_buyer when needed and rejects stand_in on new flows (AC 6)', async () => {
    const rStand = await create('staff', { kind: 'buy_digital', amount: 600_000, stand_in: emp.other })
    expect(rStand.status).toBe(400)

    await t.db.query("DELETE FROM approval_domain_approvalposition WHERE position = 'director'")
    expect((await create('staff', { kind: 'buy_digital', amount: 600_000 })).status).toBe(400)
    // Within limit (<= 500k) doesn't need director -> succeeds!
    expect((await create('staff', { kind: 'buy_digital', amount: 500_000 })).status).toBe(201)

    await t.db.query("DELETE FROM approval_domain_approvalposition WHERE position = 'hr_buyer'")
    expect((await create('staff', { kind: 'buy_digital', amount: 500_000 })).status).toBe(400)
  })

  it('validates hr_pay bill, paid_amount, and optimistic version conflict (AC 7)', async () => {
    const r = await create('leader', { kind: 'buy_digital', amount: 500_000 })
    const v = r.json.version
    expect((await decide('hr_buyer', r.json.uuid, 'approve', '', { paid_amount: 500_000 })).status).toBe(400) // missing bill
    expect((await decide('hr_buyer', r.json.uuid, 'approve', '', {}, [png()])).status).toBe(400) // missing paid_amount
    expect((await decide('hr_buyer', r.json.uuid, 'approve', '', { paid_amount: 500_001 }, [png()])).status).toBe(400) // exceeds approved
    expect((await decide('hr_buyer', r.json.uuid, 'approve', '', { paid_amount: 450_000, expected_version: v }, [png()])).status).toBe(200)
    expect((await decide('hr_buyer', r.json.uuid, 'approve', '', { paid_amount: 450_000, expected_version: v }, [png()])).status).toBe(409)
  })

  it('supports return (reject) + resubmit at every step, and refuse with required reason except hr_pay (AC 8, 12)', async () => {
    const r = await create('staff', { kind: 'buy_digital', amount: 600_000 })
    // Return at leader and resubmit -> stays at leader
    const rej1 = await decide('leader', r.json.uuid, 'reject', 'Thiếu ảnh rõ')
    expect(rej1.json.status).toBe('rejected')
    await as_('staff')
    const res1 = await t.client.post(`${BASE}/requests/${r.json.uuid}/resubmit/`, ...multipart({ note: 'Đã bổ sung' }, [png()]))
    expect(res1.json.step_key).toBe('leader')
    await decide('leader', r.json.uuid, 'approve')

    // Return at boss and resubmit -> stays at boss
    await decide('boss', r.json.uuid, 'reject', 'Xem lại giá')
    await as_('staff')
    const res2 = await t.client.post(`${BASE}/requests/${r.json.uuid}/resubmit/`, ...multipart({ note: 'Đã sửa giá' }))
    expect(res2.json.step_key).toBe('boss')
    await decide('boss', r.json.uuid, 'approve')

    // hr_pay cannot refuse (AC 12), but can return
    expect((await decide('hr_buyer', r.json.uuid, 'refuse', 'Không chi')).status).toBe(400)
    await decide('hr_buyer', r.json.uuid, 'reject', 'Sai STK')
    await as_('staff')
    const res3 = await t.client.post(`${BASE}/requests/${r.json.uuid}/resubmit/`, ...multipart({ note: 'Đã sửa STK' }))
    expect(res3.json.step_key).toBe('hr_pay')

    // Refuse at leader requires reason and closes permanently
    const r2 = await create('staff', { kind: 'buy_digital', amount: 600_000 })
    expect((await decide('leader', r2.json.uuid, 'refuse', '')).status).toBe(400)
    const ref = await decide('leader', r2.json.uuid, 'refuse', 'Không phù hợp')
    expect(ref.json.status).toBe('refused')
    await as_('staff')
    expect((await t.client.post(`${BASE}/requests/${r2.json.uuid}/resubmit/`, ...multipart({ note: 'Xin lại' }))).status).toBe(409)
  })

  it('retires old kinds for new creation while allowing payment linked to approved legacy purchase (AC 9)', async () => {
    for (const oldKind of ['purchase', 'signature', 'other', 'payment']) {
      expect((await create('staff', { kind: oldKind, amount: 100_000 })).status, oldKind).toBe(400)
    }
    const parentId = (await t.db.query<{ uuid: string }>(
      `INSERT INTO approval_domain_officialrequest (created_at, updated_at, uuid, number, kind, content, amount, due_date, level, status, current_step, furthest_step, round, version, paused_minutes, voucher_no, sent_at, step_started_at, requester_id)
       VALUES (now(), now(), gen_random_uuid(), 99, 'purchase', 'Chủ trương cũ', 500000, $2, 'low', 'approved', 5, 5, 1, 1, 0, '', now(), now(), $1) RETURNING uuid`, [emp.staff, due()])).rows[0].uuid
    await t.db.query(
      `INSERT INTO approval_domain_approvalposition (created_at, updated_at, uuid, position, employee_id)
       VALUES (clock_timestamp(), clock_timestamp(), gen_random_uuid(), 'payment_accountant', $1),
              (clock_timestamp(), clock_timestamp(), gen_random_uuid(), 'chief_accountant', $1),
              (clock_timestamp(), clock_timestamp(), gen_random_uuid(), 'general_accountant', $1),
              (clock_timestamp(), clock_timestamp(), gen_random_uuid(), 'purchase_head', $2),
              (clock_timestamp(), clock_timestamp(), gen_random_uuid(), 'ceo_assistant', $2),
              (clock_timestamp(), clock_timestamp(), gen_random_uuid(), 'treasurer', $2)`, [emp.acc_bo, emp.other])
    const pay = await create('staff', { kind: 'payment', parent: parentId, amount: 400_000 })
    expect(pay.status, pay.text).toBe(201)
  })

  it('sends within-limit info notifications and enforces visibility scope (AC 10)', async () => {
    const r = await create('leader', { kind: 'buy_digital', amount: 800_000, content: 'Mua domain, email' })
    expect(r.status).toBe(201)
    const infoNotifs = (await t.db.query<{ code: string; title: string; body: string }>(
      `SELECT e.employee_code AS code, n.title, n.body FROM dashboard_domain_notification n JOIN people_domain_employee e ON e.uuid = n.recipient_id
       WHERE n.target_uuid = $1 AND n.title LIKE 'Thông tin %'`, [r.json.uuid])).rows
    expect(infoNotifs.map(x => x.code).sort()).toEqual(['KT01', 'SEP01'])
    expect(infoNotifs[0].body).toContain('Mua domain, email')
    expect(infoNotifs[0].body).toContain('800.000 ₫')

    // Unrelated staff in another team cannot see it; boss and BackOffice accountant can
    await as_('nolead_staff')
    expect((await t.client.get(`${BASE}/requests/${r.json.uuid}/`)).status).toBe(404)
    await as_('boss')
    expect((await t.client.get(`${BASE}/requests/${r.json.uuid}/`)).status).toBe(200)
    await as_('acc_bo')
    expect((await t.client.get(`${BASE}/requests/${r.json.uuid}/`)).status).toBe(200)
  })
})
