// Unit tests for access.ts, models.ts and serializers.ts, on rows written directly.
import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it } from 'vitest'
import { type AuthUser, authUser, userById } from '@mrerp/core'
import { type TestApp, erpTestApp, makeEmployee, makeLeader, makeTeam, makeUser } from '../platform/testing.js'
import * as access from './access.js'
import { OfficialRequest, OfficialRequest_refusable_at, type OfficialRequest as Req } from './models.js'
import { DecideSerializer, PositionsSerializer, RequestCreateSerializer, person, positions_view, summary } from './serializers.js'

describe('approval_domain access', () => {
  let t: TestApp
  const emp: Record<string, string> = {}
  const uid: Record<string, number> = {}
  let alpha: string
  const sign = (who: string, signer: 'ceo' | 'director' = 'ceo', o: Partial<Req> = {}) => request(who, { kind: 'doc_sign', amount: null, signer, ...o })

  async function make(name: string, code: string, o: { team?: string; job_title?: string; rank?: string; superuser?: boolean; status?: string } = {}) {
    uid[name] = await makeUser(t.db, { username: `${name}.demo`, groups: ['People Staff'], superuser: o.superuser })
    emp[name] = await makeEmployee(t.db, { code, userId: uid[name], teamId: o.team ?? null, rank: o.rank, status: o.status })
    if (o.job_title) await t.db.query('UPDATE people_domain_employee SET job_title = $1 WHERE uuid = $2', [o.job_title, emp[name]])
  }
  async function position(name: string, pos: string) {
    await t.db.query(`INSERT INTO approval_domain_approvalposition (created_at, updated_at, uuid, position, employee_id)
      VALUES (clock_timestamp(), now(), $1, $2, $3)`, [randomUUID(), pos, emp[name]])
  }
  const user = async (name: string): Promise<AuthUser> => authUser(t.db, (await userById(t.db, uid[name]))!)
  let number = 0
  async function request(who: string, o: Partial<Req> = {}): Promise<Req> {
    const team = (await t.db.query<{ team_id: string | null }>('SELECT team_id FROM people_domain_employee WHERE uuid = $1', [emp[who]])).rows[0].team_id
    const row = {
      uuid: randomUUID(), number: ++number, kind: 'buy_device', amount: 1500000, due_date: '2026-11-21',
      content: 'Gia hạn ChatGPT\nchi tiết', status: 'in_review', current_step: 0, furthest_step: 0, round: 1, rejected_step: null,
      sent_at: '2026-11-19 04:00:00+00', step_started_at: '2026-11-19 04:00:00+00', rejected_at: null, paused_minutes: 0, closed_at: null,
      version: 1, requester_id: emp[who], requester_team_id: team, voucher_no: '', ...o,
    } as Record<string, unknown>
    const cols = Object.keys(row)
    await t.db.query(`INSERT INTO approval_domain_officialrequest (created_at, updated_at, ${cols.map(c => `"${c}"`).join(', ')})
      VALUES (now(), now(), ${cols.map((_, i) => `$${i + 1}`).join(', ')})`, cols.map(c => row[c]))
    return (await t.db.query<Req>('SELECT * FROM approval_domain_officialrequest WHERE uuid = $1', [row.uuid])).rows[0]
  }

  beforeEach(async () => {
    t = await erpTestApp([])
    number = 0
    t.rt.now = () => new Date('2026-11-19T04:30:00Z')
    alpha = await makeTeam(t.db, { code: 'ALPHA', name: 'Alpha' })
    await make('ceo', 'CEO01', { rank: 'ceo' })
    await make('leader', 'LD01', { team: alpha, rank: 'leader' })
    await makeLeader(t.db, alpha, emp.leader)
    await make('staff', 'ST01', { team: alpha })
    await make('tq', 'TQ01')
    await make('tl', 'TL01', { job_title: 'Kế toán' })
    await make('ktt', 'KTT01', { job_title: 'Kế toán' })
    await make('kt', 'KT01')
    await make('tq2', 'TQ02')
    await make('ngoc', 'NG01', { team: alpha })
    await make('admin', 'MRE0', { superuser: true })
    await make('boss', 'SEP01')
    await make('hr', 'HCNS01')
    await make('acc', 'KTBO1', { job_title: 'Kế toán', team: await makeTeam(t.db, { code: 'BACKOFFICE', name: 'BackOffice' }) })
    for (const [n, p] of [['tl', 'payment_accountant'], ['ktt', 'chief_accountant'], ['kt', 'ceo_assistant'], ['boss', 'director'], ['hr', 'hr_buyer']]) await position(n, p)
  })

  it('model helpers follow FLOWS', () => {
    const r = { kind: 'buy_other', current_step: 2, status: 'approved', number: 7 } as Req
    expect(OfficialRequest.code(r)).toBe('YC-0007')
    expect(OfficialRequest.flow(r)).toBe('buy_other')
    expect(OfficialRequest.current_key(r)).toBe('boss')
    expect(OfficialRequest.key_at(r, 99)).toBe('hr_pay')
    expect(OfficialRequest.status_text(r)).toBe('Đã hoàn tất')
    expect([0, 1, 2, 3].map(step => OfficialRequest_refusable_at(r, step))).toEqual([true, true, true, false])
    expect(OfficialRequest.flow({ kind: 'general' } as Req)).toBe('internal')
    expect(OfficialRequest.status_text({ kind: 'doc_sign', status: 'approved' } as Req)).toBe('Đã duyệt')
    expect(OfficialRequest.status_text({ kind: 'advance', status: 'rejected' } as Req)).toBe('Trả về · chờ bổ sung')
  })

  it('titles', () => {
    expect(OfficialRequest.title({ kind: 'buy_device', content: 'Gia hạn ChatGPT\nchi tiết' } as Req)).toBe('Gia hạn ChatGPT')
    expect(OfficialRequest.title({ kind: 'doc_sign', content: '  ' } as Req)).toBe('Ký văn bản')
  })

  it('creator is excluded; usable means working with an active login', async () => {
    await t.run(async () => {
      expect(await access.step_actor_ids(await request('hr'), 0)).toEqual([]) // hr_check of their own
      const r = await request('staff')
      expect(await access.step_actor_ids(r, 0)).toEqual([emp.hr])
      await t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [uid.hr])
      expect(await access.step_actor_ids(r, 0)).toEqual([])
      await t.db.query("UPDATE people_domain_employee SET employment_status = 'paused' WHERE uuid = $1", [emp.ktt])
      expect(await access.position_holders('chief_accountant')).toEqual([])
    })
  })

  it('the CEO step: the CEO, Trợ lý, and today only the delegate', async () => {
    await t.run(async () => {
      await t.db.query(`INSERT INTO approval_domain_ceodelegation (created_at, updated_at, uuid, day, revoked_at, created_by_id, delegate_id)
        VALUES (now(), now(), $1, '2026-11-19', NULL, $2, $3)`, [randomUUID(), emp.ceo, emp.tq])
      const r = await sign('staff')
      expect(await access.step_actor_ids(r, 0)).toEqual([emp.ceo, emp.kt, emp.tq])
      expect(await access.step_actor_ids(r, 1)).toEqual([emp.boss])
      expect(await access.via_for(r, emp.ceo, 0)).toEqual(['direct', null])
      expect(await access.via_for(r, emp.kt, 0)).toEqual(['ceo_assistant', null])
      expect(await access.via_for(r, emp.tq, 0)).toEqual(['delegation', '2026-11-19'])
      t.rt.now = () => new Date('2026-11-20T04:30:00Z')
      expect(await access.delegation_today()).toBeNull()
      expect(await access.step_actor_ids(r, 0)).toEqual([emp.ceo, emp.kt])
    })
  })

  it('can_decide, is_finance, can_manage_settings and can_delegate', async () => {
    await t.run(async () => {
      const r = await request('staff', { kind: 'buy_material' })
      expect(await access.can_decide(await user('leader'), r)).toBe(true)
      expect(await access.can_decide(await user('staff'), r)).toBe(false)
      expect(await access.can_decide(await user('tq'), r)).toBe(false)
      await t.db.query(`INSERT INTO approval_domain_requestdecision (uuid, round, step, action, via, delegation_day, note, created_at, actor_id, actor_user_id, request_id)
        VALUES ($1, 1, 0, 'approve', 'direct', NULL, '', now(), $2, $3, $4)`, [randomUUID(), emp.leader, uid.leader, r.uuid])
      expect((await access.decided_by(r, emp.leader))?.action).toBe('approve')
      expect(await access.can_decide(await user('leader'), r)).toBe(false)
      // tl: Kế toán outside BackOffice; ktt: holds Kế toán trưởng, not in BackOffice.
      for (const [who, yes] of [['ceo', true], ['boss', true], ['acc', true], ['admin', true], ['tq', false], ['tl', false], ['ktt', false], ['kt', false], ['hr', false], ['staff', false]] as const) {
        expect(await access.is_finance(await user(who)), who).toBe(yes)
        if (who !== 'admin') expect(await access.can_view_report(await user(who)), who).toBe(yes)
      }
      expect(await access.can_manage_settings(await user('admin'))).toBe(true)
      expect(await access.can_manage_settings(await user('staff'))).toBe(false)
      expect(await access.can_delegate(await user('ceo'))).toBe(true)
      expect(await access.can_delegate(await user('admin'))).toBe(false)
      await expect(access.archive_queryset(await user('kt'))).rejects.toMatchObject({ status: 403 })
      await t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [emp.leader])
      await expect(access.can_decide(await user('leader'), r)).rejects.toMatchObject({ status: 403, data: 'Trạng thái công việc không hợp lệ.' })
      for (const who of ['boss', 'acc', 'admin']) {
        await t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [emp[who]])
        await expect(access.is_finance(await user(who)), who).rejects.toMatchObject({ status: 403 })
      }
    })
  })

  it('visible_queryset: own, led team, position from its first step', async () => {
    await t.run(async () => {
      const mine = await request('staff', { kind: 'buy_material' }) // at the Leader
      const moved = await request('ngoc') // Thiết bị starts at hr_check
      const signing = await sign('tq2')
      const visible = async (name: string) => {
        const q = await access.visible_queryset(await user(name))
        return (await t.db.query<{ number: number }>(`SELECT r.number FROM approval_domain_officialrequest r WHERE ${q.where} ORDER BY r.sent_at DESC, r.number DESC`, q.params)).rows.map(x => x.number)
      }
      expect(await visible('staff')).toEqual([mine.number])
      expect(await visible('leader')).toEqual([moved.number, mine.number])
      expect(await visible('hr')).toEqual([moved.number]) // the check of HCNS is reached
      for (const who of ['tq', 'tl', 'ktt']) expect(await visible(who), who).toEqual([])
      expect(await visible('kt')).toEqual([signing.number]) // Trợ lý: signing requests for the CEO
      expect(await visible('ceo')).toEqual([signing.number, moved.number, mine.number])
    })
  })

  it('summary JSON', async () => {
    await t.run(async () => {
      const r = await request('staff')
      const s = await summary(r)
      expect(Object.keys(s)).toEqual(['uuid', 'code', 'title', 'kind', 'kind_label', 'amount', 'due_date', 'content', 'step_key', 'requester', 'team_name', 'status', 'status_label',
        'current_step', 'step_label', 'round', 'rejected_step', 'sent_at', 'closed_at', 'version', 'file_count', 'already_paid', 'signer'])
      expect(s).toMatchObject({ code: 'YC-0001', title: 'Gia hạn ChatGPT', kind_label: 'Thiết bị', team_name: 'Alpha',
        step_key: 'hr_check', step_label: 'HCNS kiểm tra', sent_at: '2026-11-19T04:00:00Z', file_count: 0, requester: { code: 'ST01', name: 'ST01' } })
      expect(person(null)).toBeNull()
    })
  })

  it('positions_view lists holders, candidates and today\'s delegation', async () => {
    await t.run(async () => {
      await position('tq', 'treasurer') // a row of a position that is gone is left alone and not shown
      const v = await positions_view(null)
      expect(Object.keys(v)).toEqual(['payment_accountant', 'chief_accountant', 'assistants', 'director', 'hr_buyer', 'ceo', 'candidates', 'accountant_candidates', 'delegation'])
      expect(v.payment_accountant?.code).toBe('TL01')
      expect(v.chief_accountant?.code).toBe('KTT01')
      expect(v.director?.code).toBe('SEP01')
      expect(v.ceo.map(p => p!.code)).toEqual(['CEO01'])
      expect(v.accountant_candidates.map(p => p!.code)).toEqual(['KTBO1', 'KTT01', 'TL01'])
      expect(v.delegation).toBeNull()
    })
  })

  it('input serializers raise the DRF errors', () => {
    expect(() => DecideSerializer.validate({})).toThrowError()
    expect(DecideSerializer.validate({ decision: 'approve' })).toEqual({ decision: 'approve' })
    expect(RequestCreateSerializer.validate({ kind: 'buy_other', fund_uuid: '', amount: '5' })).toEqual({ kind: 'buy_other', fund_uuid: null, amount: 5 })
    expect(() => RequestCreateSerializer.validate({ kind: 'payment', amount: '5' })).toThrowError()
    try { PositionsSerializer.validate({ payment_accountant: null }); expect.unreachable() } catch (e: any) {
      expect(e.data).toEqual({ chief_accountant: ['Trường này là bắt buộc.'] })
    }
  })
})
