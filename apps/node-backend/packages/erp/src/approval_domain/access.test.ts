// Unit tests for approval_domain/access.py, models.py and serializers.py. The Python suite (tests.py,
// test_payment_handlers.py) checks these through the API; those tests are ported with views.ts. Here the same
// fixtures as tests.py Base (tq / tl / ktt / kt / tq2 / ngoc / admin, a CEO, a Leader of ALPHA) are built directly.
import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it } from 'vitest'
import { type AuthUser, authUser, userById } from '@mrerp/core'
import { type TestApp, erpTestApp, makeEmployee, makeLeader, makeTeam, makeUser } from '../platform/testing.js'
import * as access from './access.js'
import { OfficialRequest, type OfficialRequest as Req } from './models.js'
import { DecideSerializer, PositionsSerializer, RequestCreateSerializer, detail, linked, person, positions_view, summary } from './serializers.js'

describe('approval_domain access', () => {
  let t: TestApp
  const emp: Record<string, string> = {}
  const uid: Record<string, number> = {}
  let alpha: string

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
      uuid: randomUUID(), number: ++number, kind: 'payment_request', group: 'need', quantity: null, amount: 1500000, due_date: '2026-11-21', level: 'high',
      content: 'Gia hạn ChatGPT\nchi tiết', status: 'in_review', current_step: 0, furthest_step: 0, round: 1, rejected_step: null,
      sent_at: '2026-11-19 04:00:00+00', step_started_at: '2026-11-19 04:00:00+00', rejected_at: null, paused_minutes: 0, closed_at: null,
      version: 1, requester_id: emp[who], requester_team_id: team, resource_type_id: null, parent_id: null, voucher_no: '', category_id: null,
      chosen_quote_id: null, ...o,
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
    for (const [n, p] of [['tq', 'treasurer'], ['tl', 'payment_accountant'], ['ktt', 'chief_accountant'], ['kt', 'ceo_assistant']]) await position(n, p)
  })

  it('model helpers follow FLOWS', () => {
    const r = { kind: 'payment', current_step: 5, status: 'approved', number: 7 } as Req
    expect(OfficialRequest.code(r)).toBe('YC-0007')
    expect(OfficialRequest.flow(r)).toBe('payment')
    expect(OfficialRequest.current_key(r)).toBe('assistant')
    expect(OfficialRequest.key_at(r, 99)).toBe('lock')
    expect(OfficialRequest.status_text(r)).toBe('Đã khoá hoàn tất')
    expect(OfficialRequest.returnable_at(r, 2)).toBe(true)
    expect(OfficialRequest.returnable_at({ kind: 'signature' } as Req, 3)).toBe(true)
    expect(OfficialRequest.status_text({ kind: 'purchase', status: 'rejected' } as Req)).toBe('Trả về · chờ bổ sung')
    expect(OfficialRequest.status_text({ kind: 'other', status: 'rejected' } as Req)).toBe('Bị từ chối · chờ bổ sung')
  })

  it('titles', async () => {
    await t.run(async () => {
      expect(await OfficialRequest.title(await request('staff'))).toBe('Nhu yếu phẩm · Gia hạn ChatGPT')
      expect(await OfficialRequest.title(await request('staff', { kind: 'signature', group: null, amount: null, content: '  ' }))).toBe('Trình ký')
      const purchase = await request('staff', { kind: 'purchase', group: null, amount: null, content: '' })
      expect(await OfficialRequest.title(purchase)).toBe('Duyệt chủ trương')
      const pay = await request('staff', { kind: 'payment', group: null, content: '', parent_id: purchase.uuid })
      expect(await OfficialRequest.title(pay)).toBe(`Thanh toán ${OfficialRequest.code(purchase)}`)
    })
  })

  it('legacy route: leader, treasurer (+ payment accountant), CEO (+ assistant), chief', async () => {
    await t.run(async () => {
      const r = await request('staff')
      expect(await access.step_actor_ids(r)).toEqual([emp.leader])
      expect(await access.step_actor_ids(r, 1)).toEqual([emp.tq, emp.tl])
      expect(await access.step_actor_ids(r, 2)).toEqual([emp.ceo, emp.kt])
      expect(await access.step_actor_ids(r, 3)).toEqual([emp.ktt])
      expect(await access.via_for(r, emp.tl, 1)).toEqual(['assistant', null])
      expect(await access.via_for(r, emp.tq, 1)).toEqual(['direct', null])
      expect(await access.via_for(r, emp.kt, 2)).toEqual(['ceo_assistant', null])
      expect(await access.skips_leader(r)).toBe(false)
      expect(await access.skips_leader(await request('tq'))).toBe(true) // no team
      expect(await access.skips_leader(await request('ceo'))).toBe(true)
      expect(await access.skips_leader(await request('admin'))).toBe(true)
    })
  })

  it('payment flow: the assistant has a step of its own and does not stand in for the CEO', async () => {
    await t.run(async () => {
      const r = await request('staff', { kind: 'payment', group: null })
      expect(await access.step_actor_ids(r, 6)).toEqual([emp.ceo])
      expect(await access.step_actor_ids(r, 5)).toEqual([emp.kt])
      expect(await access.step_actor_ids(r, 7)).toEqual([emp.tq])
      expect(await access.step_actor_ids(r, 1)).toEqual([]) // no purchase head yet
    })
  })

  it('creator is excluded; usable means working with an active login', async () => {
    await t.run(async () => {
      const r = await request('tq')
      expect(await access.step_actor_ids(r, 1)).toEqual([emp.tl])
      await t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [uid.tl])
      expect(await access.step_actor_ids(r, 1)).toEqual([])
      await t.db.query("UPDATE people_domain_employee SET employment_status = 'paused' WHERE uuid = $1", [emp.ktt])
      expect(await access.position_holders('chief_accountant')).toEqual([])
    })
  })

  it('CEO delegation today only; the delegate treasurer leaves the treasurer step', async () => {
    await t.run(async () => {
      await t.db.query(`INSERT INTO approval_domain_ceodelegation (created_at, updated_at, uuid, day, revoked_at, created_by_id, delegate_id)
        VALUES (now(), now(), $1, '2026-11-19', NULL, $2, $3)`, [randomUUID(), emp.ceo, emp.tq])
      const r = await request('staff')
      expect(await access.step_actor_ids(r, 2)).toEqual([emp.ceo, emp.kt, emp.tq])
      expect(await access.step_actor_ids(r, 1)).toEqual([emp.tl])
      expect(await access.via_for(r, emp.tq, 2)).toEqual(['delegation', '2026-11-19'])
      t.rt.now = () => new Date('2026-11-20T04:30:00Z')
      expect(await access.delegation_today()).toBeNull()
      expect(await access.step_actor_ids(r, 2)).toEqual([emp.ceo, emp.kt])
    })
  })

  it('stand-ins replace the holders of a step, several per key, in pick order', async () => {
    await t.run(async () => {
      const r = await request('staff', { kind: 'payment', group: null })
      for (const n of ['tq2', 'ngoc', 'staff']) {
        await t.db.query(`INSERT INTO approval_domain_requeststandin (key, created_at, employee_id, request_id) VALUES ('purchase_head', clock_timestamp(), $1, $2)`, [emp[n], r.uuid])
      }
      expect(await access.stand_in_ids(r, 'purchase_head')).toEqual([emp.tq2, emp.ngoc, emp.staff])
      expect(await access.step_actor_ids(r, 1)).toEqual([emp.tq2, emp.ngoc])
      expect(await access.stand_in_ids({ ...r, _stand_ins: undefined, _adding: true }, 'purchase_head')).toEqual([])
      expect(await access.stand_in_ids({ ...r, _stand_ins: { cashier: emp.kt } }, 'cashier')).toEqual([emp.kt])
    })
  })

  it('purchase: leader_quote is confirmed by a creator whose Leader step is skipped', async () => {
    await t.run(async () => {
      const r = await request('tq', { kind: 'purchase', group: null, amount: null })
      expect(await access.holders_for_key(r, 'leader_quote')).toEqual([emp.tq])
      expect(await access.step_actor_ids(r, 2)).toEqual([emp.tq])
      const s = await request('staff', { kind: 'purchase', group: null, amount: null })
      expect(await access.step_actor_ids(s, 2)).toEqual([emp.leader])
      expect(await access.step_actor_ids(s, 5)).toEqual([emp.tl])
    })
  })

  it('can_decide, is_finance, can_manage_settings and can_delegate', async () => {
    await t.run(async () => {
      const r = await request('staff')
      expect(await access.can_decide(await user('leader'), r)).toBe(true)
      expect(await access.can_decide(await user('staff'), r)).toBe(false)
      expect(await access.can_decide(await user('tq'), r)).toBe(false)
      await t.db.query(`INSERT INTO approval_domain_requestdecision (uuid, round, step, action, via, delegation_day, note, created_at, actor_id, actor_user_id, request_id)
        VALUES ($1, 1, 0, 'approve', 'direct', NULL, '', now(), $2, $3, $4)`, [randomUUID(), emp.leader, uid.leader, r.uuid])
      expect((await access.decided_by(r, emp.leader))?.action).toBe('approve')
      expect(await access.can_decide(await user('leader'), r)).toBe(false)
      expect(await access.is_finance(await user('tq'))).toBe(true)
      expect(await access.is_finance(await user('kt'))).toBe(false)
      expect(await access.is_finance(await user('ceo'))).toBe(true)
      expect(await access.is_finance(await user('admin'))).toBe(true)
      expect(await access.can_manage_settings(await user('admin'))).toBe(true)
      expect(await access.can_manage_settings(await user('staff'))).toBe(false)
      expect(await access.can_delegate(await user('ceo'))).toBe(true)
      expect(await access.can_delegate(await user('admin'))).toBe(false)
      await expect(access.archive_queryset(await user('kt'))).rejects.toMatchObject({ status: 403 })
      await t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [emp.leader])
      await expect(access.can_decide(await user('leader'), r)).rejects.toMatchObject({ status: 403, data: 'Trạng thái công việc không hợp lệ.' })
    })
  })

  it('visible_queryset: own, led team, decided, position from its first step, buyer, stand-in', async () => {
    await t.run(async () => {
      const mine = await request('staff')
      const moved = await request('ngoc', { furthest_step: 1 })
      const sign = await request('tq2', { kind: 'signature', group: null, amount: null })
      const visible = async (name: string) => {
        const q = await access.visible_queryset(await user(name))
        return (await t.db.query<{ number: number }>(`SELECT r.number FROM approval_domain_officialrequest r WHERE ${q.where} ORDER BY r.sent_at DESC, r.number DESC`, q.params)).rows.map(x => x.number)
      }
      expect(await visible('staff')).toEqual([mine.number])
      expect(await visible('leader')).toEqual([moved.number, mine.number])
      expect(await visible('tq')).toEqual([moved.number]) // treasurer step reached
      expect(await visible('ktt')).toEqual([])
      expect(await visible('ceo')).toEqual([sign.number, moved.number, mine.number])
      await t.db.query(`INSERT INTO approval_domain_requeststandin (key, created_at, employee_id, request_id) VALUES ('leader', now(), $1, $2)`, [emp.ktt, sign.uuid])
      expect(await visible('ktt')).toEqual([sign.number])
    })
  })

  it('summary, linked and detail JSON', async () => {
    await t.run(async () => {
      const r = await request('staff')
      const s = await summary(r)
      expect(Object.keys(s)).toEqual(['uuid', 'code', 'title', 'kind', 'kind_label', 'group', 'group_label', 'resource_type', 'quantity', 'amount',
        'due_date', 'level', 'content', 'category_name', 'parent_code', 'step_key', 'requester', 'team_name', 'status', 'status_label',
        'current_step', 'step_label', 'round', 'rejected_step', 'sent_at', 'closed_at', 'version', 'file_count', 'already_paid', 'signer'])
      expect(s).toMatchObject({ code: 'YC-0001', kind_label: 'Đề nghị chi tiền', group_label: 'Nhu yếu phẩm', team_name: 'Alpha',
        step_key: 'leader', step_label: 'Leader xác nhận', sent_at: '2026-11-19T04:00:00Z', file_count: 0, requester: { code: 'ST01', name: 'ST01' } })
      expect(await linked(r)).toEqual({ uuid: r.uuid, code: 'YC-0001', title: 'Nhu yếu phẩm · Gia hạn ChatGPT', amount: 1500000, status: 'in_review', status_label: 'Đang duyệt' })
      expect(person(null)).toBeNull()
    })
  })

  it.todo('detail() needs services._skip_reason (ported by the services agent); covered by the views tests')

  it('positions_view lists holders, candidates and today\'s delegation', async () => {
    await t.run(async () => {
      const v = await positions_view(null)
      expect(v.treasurers.map(p => p!.code)).toEqual(['TQ01'])
      expect(v.payment_accountant?.code).toBe('TL01')
      expect(v.general_accountant).toBeNull()
      expect(v.ceo.map(p => p!.code)).toEqual(['CEO01'])
      expect(v.accountant_candidates.map(p => p!.code)).toEqual(['KTT01', 'TL01'])
      expect(v.delegation).toBeNull()
    })
  })

  it('positions_view.old_flow_open: only while a request of the old flows can still move', async () => {
    await t.run(async () => {
      const open = async () => (await positions_view(null)).old_flow_open
      const set = (uuid: string, status: string) => t.db.query('UPDATE approval_domain_officialrequest SET status = $1 WHERE uuid = $2', [status, uuid])
      // The fields each kind must have (official_request_* checks).
      const make_ = (kind: string, status: string, parent_id: string | null = null) => {
        const old_money = kind === 'payment_request' || kind === 'payment_approval', signed = ['doc_sign', 'proposal', 'general'].includes(kind)
        return request('staff', { kind, status, parent_id, group: old_money ? 'need' : null, amount: signed || kind === 'signature' || kind === 'other' ? null : 1500000,
          ...(kind === 'payment_approval' ? { due_date: null, level: null } : {}), ...(signed ? { signer: 'ceo' } : {}) } as Partial<Req>)
      }
      expect(await open()).toBe(false)
      for (const kind of OfficialRequest.CREATABLE) for (const status of ['in_review', 'rejected', 'approved']) await make_(kind, status)
      for (const kind of ['payment_request', 'payment_approval', 'signature', 'other', 'payment']) for (const status of ['approved', 'cancelled', 'refused']) await make_(kind, status)
      for (const status of ['cancelled', 'refused']) await make_('purchase', status)
      expect(await open()).toBe(false)

      for (const kind of ['payment_request', 'payment_approval', 'signature', 'other', 'payment', 'purchase']) for (const status of ['in_review', 'rejected']) {
        const r = await make_(kind, status)
        expect(await open(), `${kind} ${status}`).toBe(true)
        await set(r.uuid, 'cancelled')
        expect(await open()).toBe(false)
      }
      const bought = await make_('purchase', 'approved')
      expect(await open()).toBe(true)
      const pay = await make_('payment', 'approved', bought.uuid)
      expect(await open()).toBe(false)
      for (const status of ['cancelled', 'refused']) { await set(pay.uuid, status); expect(await open(), status).toBe(true) }
    })
  })

  it('input serializers raise the DRF errors', () => {
    expect(() => DecideSerializer.validate({})).toThrowError()
    expect(DecideSerializer.validate({ decision: 'approve' })).toEqual({ decision: 'approve', confirm_lock: false })
    expect(RequestCreateSerializer.validate({ kind: 'payment', category: '', amount: '5' })).toEqual({ kind: 'payment', category: null, amount: 5 })
    try { PositionsSerializer.validate({ treasurers: [randomUUID(), randomUUID(), randomUUID()], payment_accountant: null }); expect.unreachable() } catch (e: any) {
      expect(e.data).toEqual({ treasurers: ['Ensure this field has no more than 2 elements.'], chief_accountant: ['Trường này là bắt buộc.'] })
    }
  })

  // detail is exercised once services.ts exists.
  void detail
})
