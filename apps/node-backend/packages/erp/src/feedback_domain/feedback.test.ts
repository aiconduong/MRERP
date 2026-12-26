// ADR-0177: Góp ý & Báo lỗi (feedback_domain) — phase 1 & 3a API, permissions, state transitions, filters, attachments.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { pgliteDb } from '@mrerp/core'
import { type TestApp, erpTestApp, makeEmployee, makeTeam, makeUser } from '../platform/testing.js'
import { HANDLE_FEEDBACK } from '../people_domain/capabilities.js'
import { seed_roles, sync_role_groups } from '../people_domain/roles.js'
import { settings } from '../config/settings.js'
import { register } from './urls.js'

const B = '/api/v1/feedback'
const SCHEMA = fileURLToPath(new URL('../../../../schema/', import.meta.url))
const GIF_BYTES = Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;', 'binary')
const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])

interface Upload { name: string; data: Buffer; type: string }

function multipart(fields: Record<string, unknown>, files: Upload[] = []) {
  const boundary = 'BoUnDaRyFeedbackTest'
  const parts: Buffer[] = []
  for (const [k, v] of Object.entries(fields)) {
    if (v === null || v === undefined) continue
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${String(v)}\r\n`))
  }
  for (const f of files) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="attachments"; filename="${f.name}"\r\nContent-Type: ${f.type}\r\n\r\n`))
    parts.push(f.data, Buffer.from('\r\n'))
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`))
  return { body: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } }
}

describe('feedback_domain', () => {
  let t: TestApp
  let media: string
  const uid: Record<string, number> = {}
  const emp: Record<string, string> = {}

  async function make(key: string, code: string, o: { rank?: string; groups?: string[]; perms?: string[]; status?: string; teamId?: string; name?: string } = {}) {
    uid[key] = await makeUser(t.db, { username: key, groups: o.groups ?? ['People Staff'], perms: o.perms })
    emp[key] = await makeEmployee(t.db, { code, userId: uid[key], rank: o.rank, status: o.status, teamId: o.teamId, name: o.name ?? key })
  }
  const as = (key: string) => t.client.login(uid[key])
  const create = async (body: Record<string, unknown> = {}) => {
    const r = await t.client.post(`${B}/`, { kind: 'bug', title: 'Lỗi nút lưu', body: 'Bấm lưu không phản hồi', ...body })
    expect(r.status, r.text).toBe(200)
    return r.json
  }

  beforeEach(async () => {
    media = mkdtempSync(join(tmpdir(), 'mrerp-feedback-'))
    t = await erpTestApp([register], { config: { extra: { MEDIA_ROOT: media } } })
    const teamA = await makeTeam(t.db, { code: 'TEAM_A' })
    const teamB = await makeTeam(t.db, { code: 'TEAM_B' })
    await make('ceo', 'CEO01', { rank: 'ceo', groups: ['People CEO'], teamId: teamA })
    await make('handler', 'HD01', { perms: [HANDLE_FEEDBACK], teamId: teamA })
    await make('prob', 'PRB01', { status: 'probation', teamId: teamA, name: 'Thử việc' })
    await make('anna', 'STF01', { teamId: teamA, name: 'Anna' })
    await make('bob', 'STF02', { teamId: teamB, name: 'Bob' })
    await make('paused', 'PAU01', { status: 'suspended', teamId: teamA })
    await make('left', 'TER01', { status: 'terminated', teamId: teamA })
    uid.nobody = await makeUser(t.db, { username: 'nobody', groups: ['People Staff'] })
  })

  afterEach(() => {
    rmSync(media, { recursive: true, force: true })
  })

  it('allows probation and official across teams; rejects unauthenticated, suspended, terminated, unlinked', async () => {
    t.client.logout()
    expect((await t.client.get(`${B}/`)).status).toBe(403)
    expect((await t.client.post(`${B}/`, { kind: 'bug', title: 'x', body: 'y' })).status).toBe(403)

    for (const k of ['paused', 'left', 'nobody']) {
      await as(k)
      expect((await t.client.get(`${B}/`)).status, k).toBe(403)
      expect((await t.client.post(`${B}/`, { kind: 'bug', title: 'x', body: 'y' })).status, k).toBe(403)
    }

    await as('prob')
    const p = await create({ kind: 'improvement', title: 'Đề xuất mới', body: 'Thêm bộ lọc' })
    expect(p.status).toBe('pending')
    expect(p.closed).toBe(false)
    expect(p.author).toEqual({ uuid: emp.prob, name: 'Thử việc' })

    // Pending issue is hidden from other teams until approved
    await as('bob')
    expect((await t.client.get(`${B}/`)).json.results.map((x: any) => x.uuid)).not.toContain(p.uuid)

    await as('ceo')
    expect((await t.client.post(`${B}/${p.uuid}/actions/`, { action: 'approve' })).status).toBe(200)

    await as('bob') // different team sees after approval
    const list = await t.client.get(`${B}/`)
    expect(list.status).toBe(200)
    expect(list.json.results.map((x: any) => x.uuid)).toContain(p.uuid)
  })

  it('enforces permissions, author close/reopen, reject reason, and 409 conflicts', async () => {
    await as('anna')
    const issue = await create()
    const id = issue.uuid

    // Pending issue: outsider & handler-only get 404
    await as('bob')
    for (const action of ['approve', 'start', 'done', 'close']) {
      expect((await t.client.post(`${B}/${id}/actions/`, { action })).status, action).toBe(404)
    }
    await as('handler')
    expect((await t.client.post(`${B}/${id}/actions/`, { action: 'approve' })).status).toBe(404)

    // Author can close & reopen while pending
    await as('anna')
    expect((await t.client.get(`${B}/${id}/`)).json.actions).toEqual(['close'])
    let res = await t.client.post(`${B}/${id}/actions/`, { action: 'close' })
    expect(res.status).toBe(200)
    expect(res.json.closed).toBe(true)
    expect(res.json.actions).toEqual(['reopen'])
    res = await t.client.post(`${B}/${id}/actions/`, { action: 'reopen' })
    expect(res.status).toBe(200)
    expect(res.json.closed).toBe(false)

    // Reviewer (not author) on pending: only approve, reject (cannot close)
    await as('ceo')
    expect((await t.client.get(`${B}/${id}/`)).json.actions).toEqual(['approve', 'reject'])
    expect((await t.client.post(`${B}/${id}/actions/`, { action: 'close' })).status).toBe(403)

    // CEO approves -> now public: bob gets 403 on all actions, handler gets 403 on approve/reject
    res = await t.client.post(`${B}/${id}/actions/`, { action: 'approve' })
    expect(res.status).toBe(200)
    expect(res.json.status).toBe('approved')
    expect((await t.client.post(`${B}/${id}/actions/`, { action: 'close' })).status).toBe(403)

    // Author cannot close approved/in_progress/done (403, actions = [])
    await as('anna')
    expect((await t.client.get(`${B}/${id}/`)).json.actions).toEqual([])
    expect((await t.client.post(`${B}/${id}/actions/`, { action: 'close' })).status).toBe(403)

    await as('bob')
    for (const action of ['approve', 'start', 'done', 'close']) {
      expect((await t.client.post(`${B}/${id}/actions/`, { action })).status, action).toBe(403)
    }
    expect((await t.client.post(`${B}/${id}/actions/`, { action: 'reject', reason: 'no' })).status).toBe(403)

    // Approving again -> 409
    await as('ceo')
    expect((await t.client.post(`${B}/${id}/actions/`, { action: 'approve' })).status).toBe(409)

    await as('handler')
    expect((await t.client.get(`${B}/${id}/`)).json.actions).toEqual(['start'])
    expect((await t.client.post(`${B}/${id}/actions/`, { action: 'approve' })).status).toBe(403)
    expect((await t.client.post(`${B}/${id}/actions/`, { action: 'close' })).status).toBe(403)
    expect((await t.client.post(`${B}/${id}/actions/`, { action: 'done' })).status).toBe(409)
    expect((await t.client.get(`${B}/${id}/`)).json.status).toBe('approved')
    res = await t.client.post(`${B}/${id}/actions/`, { action: 'start' })
    expect(res.status).toBe(200)
    expect(res.json.status).toBe('in_progress')
    expect(res.json.actions).toEqual(['done'])
    // Reviewer cannot close in_progress (403)
    await as('ceo')
    expect((await t.client.post(`${B}/${id}/actions/`, { action: 'close' })).status).toBe(403)
    // Author cannot close in_progress
    await as('anna')
    expect((await t.client.get(`${B}/${id}/`)).json.actions).toEqual([])
    expect((await t.client.post(`${B}/${id}/actions/`, { action: 'close' })).status).toBe(403)

    await as('handler')
    // Starting again while in_progress -> 409
    const startAgain = await t.client.post(`${B}/${id}/actions/`, { action: 'start' })
    expect(startAgain.status).toBe(409)
    expect(startAgain.json.code).toBe('conflict')
    expect((await t.client.post(`${B}/${id}/actions/`, { action: 'close' })).status).toBe(403)

    res = await t.client.post(`${B}/${id}/actions/`, { action: 'done' })
    expect(res.status).toBe(200)
    expect(res.json.status).toBe('done')
    expect(res.json.closed).toBe(false)
    expect(res.json.actions).toEqual([])
    expect((await t.client.post(`${B}/${id}/actions/`, { action: 'close' })).status).toBe(403)
    expect((await t.client.post(`${B}/${id}/actions/`, { action: 'reopen' })).status).toBe(403)

    // Author cannot reopen done (403, actions = []); reviewer CAN reopen (Làm lại) and close
    await as('anna')
    expect((await t.client.get(`${B}/${id}/`)).json.actions).toEqual([])
    expect((await t.client.post(`${B}/${id}/actions/`, { action: 'reopen' })).status).toBe(403)

    await as('ceo')
    expect((await t.client.get(`${B}/${id}/`)).json.actions).toEqual(['close', 'reopen'])
    res = await t.client.post(`${B}/${id}/actions/`, { action: 'reopen' })
    expect(res.status).toBe(200)
    expect(res.json.status).toBe('approved')
    expect(res.json.closed).toBe(false)

    await as('handler')
    expect((await t.client.get(`${B}/${id}/`)).json.actions).toEqual(['start'])
    await t.client.post(`${B}/${id}/actions/`, { action: 'start' })
    await t.client.post(`${B}/${id}/actions/`, { action: 'done' })

    await as('ceo')
    res = await t.client.post(`${B}/${id}/actions/`, { action: 'close' })
    expect(res.status).toBe(200)
    expect(res.json.closed).toBe(true)
    expect(res.json.status).toBe('done')

    await as('handler')
    expect((await t.client.post(`${B}/${id}/actions/`, { action: 'reopen' })).status).toBe(403)

    // Stream has 9 action entries
    expect(res.json.comments.map((c: any) => c.action)).toEqual(['close', 'reopen', 'approve', 'start', 'done', 'reopen', 'start', 'done', 'close'])

    // New issue: reject requires reason (400), closes issue, author cannot reopen (403), CEO can reopen -> pending
    await as('anna')
    const issue2 = await create({ title: 'Bài bị từ chối' })
    await as('ceo')
    expect((await t.client.post(`${B}/${issue2.uuid}/actions/`, { action: 'reject', reason: '   ' })).status).toBe(400)
    const rej = await t.client.post(`${B}/${issue2.uuid}/actions/`, { action: 'reject', reason: 'Trùng yêu cầu' })
    expect(rej.status).toBe(200)
    expect(rej.json.status).toBe('rejected')
    expect(rej.json.closed).toBe(true)
    expect(rej.json.comments[0].body).toBe('Trùng yêu cầu')

    await as('anna')
    expect((await t.client.post(`${B}/${issue2.uuid}/actions/`, { action: 'reopen' })).status).toBe(403)
    await as('handler')
    expect((await t.client.post(`${B}/${issue2.uuid}/actions/`, { action: 'reopen' })).status).toBe(404)

    await as('ceo')
    const reo = await t.client.post(`${B}/${issue2.uuid}/actions/`, { action: 'reopen' })
    expect(reo.status).toBe(200)
    expect(reo.json.status).toBe('pending')
    expect(reo.json.closed).toBe(false)
  })

  // ADR 20261225-gop-y-dong-va-xin-mo-lai
  const act = (id: string, action: string, reason?: string) => t.client.post(`${B}/${id}/actions/`, { action, reason })
  const titles = async () => {
    const rows = (await t.db.query<{ recipient_id: string; title: string; body: string }>('SELECT recipient_id, title, body FROM dashboard_domain_notification')).rows
    const who = Object.fromEntries(Object.entries(emp).map(([k, v]) => [v, k]))
    return rows.map(r => `${who[r.recipient_id]}: ${r.title} | ${r.body}`).sort()
  }
  const clear = () => t.db.query('DELETE FROM dashboard_domain_notification')
  /** An issue of anna's, done and closed by ceo; `handler` worked on it. */
  const closedDone = async () => {
    await as('anna'); const issue = await create()
    await as('ceo'); await act(issue.uuid, 'approve')
    await as('handler'); await act(issue.uuid, 'start'); await act(issue.uuid, 'done')
    await as('ceo'); expect((await act(issue.uuid, 'close')).status).toBe(200)
    await clear()
    return issue
  }

  it('a closed issue takes no comment, reply or image from anyone; old comments stay; comment_count excludes actions', async () => {
    await as('anna')
    const issue = await create()
    const first = await t.client.post(`${B}/${issue.uuid}/comments/`, { body: 'Bổ sung thêm thông tin' })
    expect(first.status).toBe(200)
    await act(issue.uuid, 'close')
    const files = () => readdirSync(media, { recursive: true, withFileTypes: true }).filter(f => f.isFile()).length
    for (const k of ['anna', 'ceo']) {
      await as(k)
      const c = await t.client.post(`${B}/${issue.uuid}/comments/`, { body: 'Thêm nữa' })
      expect(c.status, k).toBe(409)
      expect(c.text).toContain('Góp ý đã đóng')
      expect((await t.client.post(`${B}/${issue.uuid}/comments/`, { body: 'x', parent: first.json.uuid })).status).toBe(409)
      const m = multipart({ body: '' }, [{ name: 'a.png', data: PNG_BYTES, type: 'image/png' }])
      expect((await t.client.post(`${B}/${issue.uuid}/comments/`, m.body, m.headers)).status).toBe(409)
    }
    expect(files()).toBe(0)
    await as('bob') // cannot see it: still 404, not 409
    expect((await t.client.post(`${B}/${issue.uuid}/comments/`, { body: 'x' })).status).toBe(404)
    await as('anna')
    const detail = await t.client.get(`${B}/${issue.uuid}/`)
    expect(detail.json.comment_count).toBe(1)
    expect(detail.json.comments.map((x: any) => x.action)).toEqual(['', 'close'])
    await act(issue.uuid, 'reopen')
    expect((await t.client.post(`${B}/${issue.uuid}/comments/`, { body: 'Mở rồi' })).status).toBe(200)
  })

  it('ask_reopen: anyone who sees a done and closed issue, once, with a reason; not reviewers, not other states', async () => {
    const { uuid: id, number } = await closedDone()
    const inList = async () => (await t.client.get(`${B}/?state=closed`)).json.results.find((x: any) => x.uuid === id).reopen_pending
    await as('ceo')
    expect((await t.client.get(`${B}/${id}/`)).json).toMatchObject({ actions: ['reopen'], reopen_pending: false })
    expect((await act(id, 'ask_reopen', 'x')).status).toBe(403)
    for (const k of ['anna', 'handler', 'bob']) {
      await as(k)
      expect((await t.client.get(`${B}/${id}/`)).json.actions, k).toEqual(['ask_reopen'])
    }
    expect(await inList()).toBe(false)
    for (const reason of [undefined, '  ', 'x'.repeat(5001)]) expect((await act(id, 'ask_reopen', reason)).status).toBe(400)
    const asked = await act(id, 'ask_reopen', 'Vẫn còn lỗi')
    expect(asked.status, asked.text).toBe(200)
    expect(asked.json).toMatchObject({ closed: true, status: 'done', reopen_pending: true, actions: [] })
    expect(asked.json.comments.at(-1)).toMatchObject({ action: 'ask_reopen', body: 'Vẫn còn lỗi' })
    expect(await inList()).toBe(true)
    const head = `Góp ý #${number} đã đóng: có người xin mở lại | Vẫn còn lỗi`
    expect(await titles()).toEqual([`ceo: ${head}`, `handler: ${head}`])
    await as('anna')
    expect((await act(id, 'ask_reopen', 'Tôi cũng xin')).status).toBe(409)
    await as('ceo')
    expect((await t.client.get(`${B}/${id}/`)).json.actions).toEqual(['reopen', 'deny_reopen'])

    // Not closed, waiting for approval, closed by its author, rejected
    await as('anna')
    const p = await create()
    expect((await act(p.uuid, 'ask_reopen', 'x')).status).toBe(409)
    await as('bob')
    expect((await act(p.uuid, 'ask_reopen', 'x')).status).toBe(404)
    await as('anna')
    expect((await act(p.uuid, 'close')).json.actions).toEqual(['reopen'])
    expect((await act(p.uuid, 'ask_reopen', 'x')).status).toBe(409)
    await act(p.uuid, 'reopen')
    await as('ceo'); await act(p.uuid, 'reject', 'Trùng')
    await as('anna')
    expect((await t.client.get(`${B}/${p.uuid}/`)).json).toMatchObject({ actions: [], reopen_pending: false })
    expect((await act(p.uuid, 'ask_reopen', 'x')).status).toBe(409)
    // Done but not accepted yet
    const d = await create()
    await as('ceo'); await act(d.uuid, 'approve')
    await as('handler'); await act(d.uuid, 'start'); await act(d.uuid, 'done')
    expect((await act(d.uuid, 'ask_reopen', 'x')).status).toBe(409)
  })

  it('deny_reopen: reviewers only, only while a request waits; then it can be asked again and reopened', async () => {
    const { uuid: id, number, title } = await closedDone()
    await as('ceo')
    expect((await act(id, 'deny_reopen', 'x')).status).toBe(409)
    await as('bob'); await act(id, 'ask_reopen', 'Lần một')
    for (const k of ['bob', 'handler', 'anna']) { await as(k); expect((await act(id, 'deny_reopen', 'x')).status, k).toBe(403) }
    await clear()
    await as('ceo')
    expect((await act(id, 'deny_reopen', ' ')).status).toBe(400)
    const denied = await act(id, 'deny_reopen', 'Đã sửa ở bản mới')
    expect(denied.status, denied.text).toBe(200)
    expect(denied.json).toMatchObject({ closed: true, status: 'done', reopen_pending: false, actions: ['reopen'] })
    expect(await titles()).toEqual([`bob: Góp ý #${number} không được mở lại | Đã sửa ở bản mới`])
    expect((await act(id, 'deny_reopen', 'nữa')).status).toBe(409)

    await as('prob')
    const long = 'dài '.repeat(1000).trim() // a notification holds 500 characters, the history keeps all
    const again = (await act(id, 'ask_reopen', long)).json
    expect(again.reopen_pending).toBe(true)
    expect(again.comments.at(-1).body).toBe(long)
    expect((await titles()).filter(x => x.includes('có người xin mở lại'))).toHaveLength(2)
    await clear()
    await as('ceo')
    const open = await act(id, 'reopen')
    expect(open.json).toMatchObject({ closed: false, status: 'approved', reopen_pending: false })
    const head = `Góp ý #${number} đã được mở lại | ${title}`
    expect(await titles()).toEqual([`anna: ${head}`, `bob: ${head}`, `handler: ${head}`, `prob: ${head}`])

    // Closed again: the people who asked last time are not told about the next reopening.
    await as('handler'); await act(id, 'start'); await act(id, 'done')
    await as('ceo'); await act(id, 'close'); await clear()
    await act(id, 'reopen')
    expect(await titles()).toEqual([`anna: ${head}`, `handler: ${head}`])
  })

  it('a comment tells the author, commenters, people in the history and every handler once; a hidden issue never tells handlers', async () => {
    const helper = await makeUser(t.db, { username: 'helper', groups: ['People Staff'], perms: [HANDLE_FEEDBACK] })
    emp.helper = await makeEmployee(t.db, { code: 'HD02', userId: helper, name: 'helper' })
    await as('anna')
    const { uuid: id, number } = await create()
    await clear()
    await t.client.post(`${B}/${id}/comments/`, { body: 'Chưa duyệt' })
    expect(await titles()).toEqual([])
    await as('ceo'); await t.client.post(`${B}/${id}/comments/`, { body: 'Hỏi thêm' })
    expect(await titles()).toEqual([`anna: Bình luận mới ở góp ý #${number} | Hỏi thêm`])

    await act(id, 'approve')
    await as('handler'); await act(id, 'start')
    // No longer allowed to handle, but has worked on it.
    await t.db.query('DELETE FROM auth_user_user_permissions WHERE user_id = $1', [uid.handler])
    await as('bob'); const bob = (await t.client.post(`${B}/${id}/comments/`, { body: 'Tôi cũng bị' })).json
    await clear()
    await as('prob'); await t.client.post(`${B}/${id}/comments/`, { body: 'Bổ sung' })
    expect(await titles()).toEqual(['anna', 'bob', 'ceo', 'handler', 'helper'].map(k => `${k}: Bình luận mới ở góp ý #${number} | Bổ sung`))
    await clear()
    await t.client.login(helper); await t.client.post(`${B}/${id}/comments/`, { body: 'Đang xem', parent: bob.uuid })
    expect(await titles()).toEqual([
      ...['anna'].map(k => `${k}: Bình luận mới ở góp ý #${number} | Đang xem`),
      `bob: Có người trả lời bình luận của bạn ở góp ý #${number} | Đang xem`,
      ...['ceo', 'handler', 'prob'].map(k => `${k}: Bình luận mới ở góp ý #${number} | Đang xem`),
    ])
  })

  it('filters by state, kind, mine, literal q, pagination, and counts', async () => {
    await as('anna')
    const a1 = await create({ kind: 'bug', title: 'Lỗi 100% ở bảng', body: 'Chi tiết' })
    const a2 = await create({ kind: 'improvement', title: 'Góp ý foo_bar', body: 'Nội dung' })
    await as('ceo')
    await t.client.post(`${B}/${a1.uuid}/actions/`, { action: 'approve' })
    await t.client.post(`${B}/${a2.uuid}/actions/`, { action: 'approve' })
    await as('handler')
    await t.client.post(`${B}/${a1.uuid}/actions/`, { action: 'start' })
    await t.client.post(`${B}/${a1.uuid}/actions/`, { action: 'done' })
    await as('ceo')
    await t.client.post(`${B}/${a1.uuid}/actions/`, { action: 'close' })

    await as('bob')
    for (let i = 0; i < 21; i++) await create({ kind: 'bug', title: `Bug ${i}`, body: 'b' })

    const p1 = await t.client.get(`${B}/?state=open&page=1`)
    expect(p1.status).toBe(200)
    expect(p1.json.open_count).toBe(22)
    expect(p1.json.closed_count).toBe(1)
    expect(p1.json.results).toHaveLength(20)

    const p2 = await t.client.get(`${B}/?state=open&page=2`)
    expect(p2.json.results).toHaveLength(2)

    const qPct = await t.client.get(`${B}/?state=closed&q=${encodeURIComponent('100%')}`)
    expect(qPct.json.closed_count).toBe(1)
    expect(qPct.json.open_count).toBe(0)
    expect(qPct.json.results).toHaveLength(1)

    const qUnder = await t.client.get(`${B}/?q=${encodeURIComponent('FOO_BAR')}`)
    expect(qUnder.json.results).toHaveLength(1)

    await as('anna')
    const mine = await t.client.get(`${B}/?mine=1&kind=improvement`)
    expect(mine.json.results).toHaveLength(1)
  })

  it('validates inputs with 400 validation_error', async () => {
    await as('anna')
    expect((await t.client.post(`${B}/`, { kind: 'other', title: 'a', body: 'b' })).status).toBe(400)
    expect((await t.client.post(`${B}/`, { kind: 'bug', title: '   ', body: 'b' })).status).toBe(400)
    expect((await t.client.post(`${B}/`, { kind: 'bug', title: 'a'.repeat(201), body: 'b' })).status).toBe(400)
    expect((await t.client.post(`${B}/`, { kind: 'bug', title: 'a', body: 'b'.repeat(5001) })).status).toBe(400)
    expect((await t.client.get(`${B}/?state=invalid`)).status).toBe(400)
    expect((await t.client.get(`${B}/?page=10001`)).status).toBe(400)
  })

  it('returns viewer-specific actions on pending issue and allows rank:ceo role to approve', async () => {
    await as('anna')
    const issue = await create({ title: 'Kiểm tra actions' })

    // Author on pending: can close
    expect((await t.client.get(`${B}/${issue.uuid}/`)).json.actions).toEqual(['close'])

    // Other user on pending: 404 (not public yet)
    await as('bob')
    expect((await t.client.get(`${B}/${issue.uuid}/`)).status).toBe(404)

    // Reviewer (CEO) on pending: approve, reject (cannot close)
    await as('ceo')
    expect((await t.client.get(`${B}/${issue.uuid}/`)).json.actions).toEqual(['approve', 'reject'])

    // rank:ceo role from people_domain_role also grants review_feedback and can approve
    await t.run(() => seed_roles())
    const ceo2Uid = await makeUser(t.db, { username: 'ceo2', groups: ['People Staff'] })
    const ceo2EmpId = await makeEmployee(t.db, { code: 'CEO02', userId: ceo2Uid, rank: 'ceo' })
    const ceo2Emp = (await t.db.query<any>('SELECT * FROM people_domain_employee WHERE uuid = $1', [ceo2EmpId])).rows[0]
    await t.run(() => sync_role_groups(ceo2Emp))

    await t.client.login(ceo2Uid)
    const d = await t.client.get(`${B}/${issue.uuid}/`)
    expect(d.json.actions).toEqual(['approve', 'reject'])
    const appRes = await t.client.post(`${B}/${issue.uuid}/actions/`, { action: 'approve' })
    expect(appRes.status).toBe(200)
    expect(appRes.json.status).toBe('approved')
  })

  it('erp-feedback.sql is idempotent and grants only review_feedback to CEO by default', async () => {
    const sql = (f: string) => readFileSync(SCHEMA + f, 'utf8')
    const db = await pgliteDb([sql('erp.sql'), sql('erp-reference.sql'), sql('erp-role-matrix.sql'), sql('erp-feedback.sql'), sql('erp-feedback.sql'), sql('erp-feedback-reopen-request.sql'), sql('erp-feedback-reopen-request.sql')])
    const checks = (await db.query<{ d: string }>("SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conrelid = 'feedback_domain_comment'::regclass AND contype = 'c'")).rows
    expect(checks).toHaveLength(1)
    expect(checks[0].d).toContain('ask_reopen')
    expect(checks[0].d).toContain('deny_reopen')

    const perms = await db.query<{ codename: string }>(
      `SELECT p.codename FROM auth_permission p JOIN django_content_type ct ON ct.id = p.content_type_id
       WHERE ct.app_label = 'people_domain' AND p.codename IN ('review_feedback', 'handle_feedback')`,
    )
    expect(perms.rows).toHaveLength(2)

    const ceoPerms = await db.query<{ codename: string }>(
      `SELECT p.codename FROM auth_group g JOIN auth_group_permissions gp ON gp.group_id = g.id
       JOIN auth_permission p ON p.id = gp.permission_id WHERE g.name = 'People CEO' AND p.codename IN ('review_feedback', 'handle_feedback')`,
    )
    expect(ceoPerms.rows.map(r => r.codename)).toEqual(['review_feedback'])

    const handleGrants = await db.query(
      `SELECT 1 FROM auth_group_permissions gp JOIN auth_permission p ON p.id = gp.permission_id WHERE p.codename = 'handle_feedback'`,
    )
    expect(handleGrants.rows).toHaveLength(0)
  })

  it('uploads and downloads image attachments on issues and image-only comments', async () => {
    await as('anna')
    const m = multipart({ kind: 'bug', title: 'Lỗi màn hình', body: 'Xem ảnh' }, [{ name: 'shot.gif', data: GIF_BYTES, type: 'image/gif' }])
    const created = await t.client.post(`${B}/`, m.body, m.headers)
    expect(created.status, created.text).toBe(200)
    expect(created.json.attachments).toHaveLength(1)
    const att = created.json.attachments[0]
    expect(att.name).toBe('shot.gif')
    expect(att.size).toBe(GIF_BYTES.length)
    expect(att.url).toBe(`${B}/attachments/${att.uuid}/download/`)

    await as('ceo')
    await t.client.post(`${B}/${created.json.uuid}/actions/`, { action: 'approve' })

    // Another active employee can download exact bytes once approved
    await as('bob')
    const dl = await t.client.get(att.url)
    expect(dl.status).toBe(200)
    expect(dl.text).toBe(GIF_BYTES.toString('binary'))

    // Non-employee / unauthenticated / terminated cannot download
    for (const k of ['nobody', 'left']) {
      await as(k)
      expect((await t.client.get(att.url)).status, k).toBe(403)
    }
    t.client.logout()
    expect((await t.client.get(att.url)).status).toBe(403)

    // Comment with image only (empty body) succeeds; empty comment without image is 400
    await as('anna')
    expect((await t.client.post(`${B}/${created.json.uuid}/comments/`, { body: '   ' })).status).toBe(400)
    const mc = multipart({ body: '   ' }, [{ name: 'pasted.png', data: PNG_BYTES, type: 'image/png' }])
    const c = await t.client.post(`${B}/${created.json.uuid}/comments/`, mc.body, mc.headers)
    expect(c.status, c.text).toBe(200)
    expect(c.json.body).toBe('')
    expect(c.json.attachments).toHaveLength(1)

    const detail = await t.client.get(`${B}/${created.json.uuid}/`)
    expect(detail.json.comments[1].attachments).toHaveLength(1)
    expect((await t.client.get(c.json.attachments[0].url)).status).toBe(200)
  })

  it('rejects >5 images, >5MB, non-image extensions, and fake PNG without leaving DB rows', async () => {
    await as('anna')
    const countRows = async () => {
      const i = Number((await t.db.query<{ c: string }>('SELECT COUNT(*) AS c FROM feedback_domain_issue')).rows[0].c)
      const c = Number((await t.db.query<{ c: string }>('SELECT COUNT(*) AS c FROM feedback_domain_comment')).rows[0].c)
      const a = Number((await t.db.query<{ c: string }>('SELECT COUNT(*) AS c FROM feedback_domain_attachment')).rows[0].c)
      return { i, c, a }
    }

    const six = Array.from({ length: 6 }, (_, idx) => ({ name: `${idx}.png`, data: PNG_BYTES, type: 'image/png' }))
    const over5MB = [{ name: 'big.png', data: Buffer.concat([PNG_BYTES, Buffer.alloc(5 * 1024 * 1024)]), type: 'image/png' }]
    const pdf = [{ name: 'doc.pdf', data: Buffer.from('%PDF-1.4\n'), type: 'application/pdf' }]
    const fakePng = [{ name: 'fake.png', data: Buffer.from('not a real png'), type: 'image/png' }]

    for (const files of [six, over5MB, pdf, fakePng]) {
      const m = multipart({ kind: 'bug', title: 'Bad', body: 'Bad' }, files)
      const res = await t.client.post(`${B}/`, m.body, m.headers)
      expect(res.status, res.text).toBe(400)
      expect(await countRows()).toEqual({ i: 0, c: 0, a: 0 })
    }
  })

  it('supports voting, vote errors (400/403/404/409), and sorting by votes', async () => {
    await as('anna')
    const i1 = await create({ title: 'Ít người gặp' })
    const i2 = await create({ title: 'Nhiều người gặp' })
    await as('ceo')
    await t.client.post(`${B}/${i1.uuid}/actions/`, { action: 'approve' })
    await t.client.post(`${B}/${i2.uuid}/actions/`, { action: 'approve' })
    await as('anna')
    expect(i1.vote_count).toBe(0)
    expect(i1.voted).toBe(false)

    // Author cannot vote own issue (403); invalid voted (400); missing issue (404)
    expect((await t.client.post(`${B}/${i1.uuid}/vote/`, { voted: true })).status).toBe(403)
    expect((await t.client.post(`${B}/${i1.uuid}/vote/`, { voted: 'yes' })).status).toBe(400)
    expect((await t.client.post(`${B}/00000000-0000-4000-8000-000000000000/vote/`, { voted: true })).status).toBe(404)
    expect((await t.client.get(`${B}/?sort=bad`)).status).toBe(400)

    // Bob and handler vote i2; bob votes i1 then unvotes; repeat is idempotent
    await as('bob')
    let v = await t.client.post(`${B}/${i2.uuid}/vote/`, { voted: true })
    expect(v.status).toBe(200)
    expect(v.json).toEqual({ vote_count: 1, voted: true })
    v = await t.client.post(`${B}/${i2.uuid}/vote/`, { voted: true })
    expect(v.json).toEqual({ vote_count: 1, voted: true })

    await as('handler')
    v = await t.client.post(`${B}/${i2.uuid}/vote/`, { voted: true })
    expect(v.json).toEqual({ vote_count: 2, voted: true })

    // Sort by votes puts i2 first; sort=new puts i2 first too if created after, so test i1 having 1 vote vs i2 having 0?
    // Wait: i2 was created after i1, so let's vote i1 by bob & prob so i1 has 2 votes? Even simpler: i2 has 2, create i3 (newest, 0 votes)
    await as('anna')
    const i3 = await create({ title: 'Mới nhất 0 vote' })
    await as('ceo')
    await t.client.post(`${B}/${i3.uuid}/actions/`, { action: 'approve' })
    await as('bob')
    const byNew = await t.client.get(`${B}/?sort=new`)
    expect(byNew.json.results.map((x: any) => x.uuid)).toEqual([i3.uuid, i2.uuid, i1.uuid])
    const byVotes = await t.client.get(`${B}/?sort=votes`)
    expect(byVotes.json.results.map((x: any) => x.uuid)).toEqual([i2.uuid, i3.uuid, i1.uuid])
    expect(byVotes.json.results[0].voted).toBe(true)
    expect(byVotes.json.results[0].vote_count).toBe(2)

    // Unvote
    v = await t.client.post(`${B}/${i2.uuid}/vote/`, { voted: false })
    expect(v.json).toEqual({ vote_count: 1, voted: false })

    // Closed issue -> 409
    await as('handler')
    await t.client.post(`${B}/${i1.uuid}/actions/`, { action: 'start' })
    await t.client.post(`${B}/${i1.uuid}/actions/`, { action: 'done' })
    await as('ceo')
    await t.client.post(`${B}/${i1.uuid}/actions/`, { action: 'close' })
    await as('bob')
    expect((await t.client.post(`${B}/${i1.uuid}/vote/`, { voted: true })).status).toBe(409)
  })

  it('sends deduplicated web notifications to exact recipients without notifying the actor', async () => {
    const notifs = async (key: string) => (await t.db.query<{ kind: string; title: string; body: string; target_type: string; target_uuid: string }>(
      'SELECT kind, title, body, target_type, target_uuid FROM dashboard_domain_notification WHERE recipient_id = $1 ORDER BY created_at',
      [emp[key]],
    )).rows
    const clearNotifs = () => t.db.query('DELETE FROM dashboard_domain_notification')

    // 1. New issue -> REVIEW_FEEDBACK (ceo), not author (anna)
    await as('anna')
    const issue = await create({ title: 'Lỗi xuất Excel' })
    expect(await notifs('ceo')).toHaveLength(1)
    expect((await notifs('ceo'))[0]).toMatchObject({ kind: 'feedback', target_type: 'feedback', target_uuid: issue.uuid, body: 'Lỗi xuất Excel' })
    expect(await notifs('anna')).toHaveLength(0)

    // Vote does NOT create notification
    await clearNotifs()
    await as('bob')
    await t.client.post(`${B}/${issue.uuid}/vote/`, { voted: true })
    expect((await t.db.query('SELECT 1 FROM dashboard_domain_notification')).rows).toHaveLength(0)

    // 2. Approve -> author (anna) + HANDLE_FEEDBACK (handler), not ceo
    await as('ceo')
    await t.client.post(`${B}/${issue.uuid}/actions/`, { action: 'approve' })
    expect(await notifs('anna')).toHaveLength(1)
    expect(await notifs('handler')).toHaveLength(1)
    expect(await notifs('ceo')).toHaveLength(0)

    // 3. start -> author (anna); done -> author (anna) + REVIEW_FEEDBACK (ceo), not handler
    await clearNotifs()
    await as('handler')
    await t.client.post(`${B}/${issue.uuid}/actions/`, { action: 'start' })
    expect(await notifs('anna')).toHaveLength(1)
    expect(await notifs('ceo')).toHaveLength(0)
    await t.client.post(`${B}/${issue.uuid}/actions/`, { action: 'done' })
    expect(await notifs('anna')).toHaveLength(2)
    expect(await notifs('ceo')).toHaveLength(1)
    expect((await notifs('ceo'))[0].title).toBe(`Góp ý #${issue.number} chờ nghiệm thu`)
    expect(await notifs('handler')).toHaveLength(0)

    // 3b. reopen from done (Làm lại) -> author + handler; close from done (Duyệt hoàn thành) -> author
    await clearNotifs()
    await as('ceo')
    await t.client.post(`${B}/${issue.uuid}/actions/`, { action: 'reopen' })
    expect((await notifs('anna'))[0].title).toBe(`Góp ý #${issue.number} cần làm lại`)
    expect((await notifs('handler'))[0].title).toBe(`Góp ý #${issue.number} cần làm lại`)
    expect(await notifs('ceo')).toHaveLength(0)

    await as('handler')
    await t.client.post(`${B}/${issue.uuid}/actions/`, { action: 'start' })
    await t.client.post(`${B}/${issue.uuid}/actions/`, { action: 'done' })
    await clearNotifs()
    await as('ceo')
    await t.client.post(`${B}/${issue.uuid}/actions/`, { action: 'close' })
    expect((await notifs('anna'))[0].title).toBe(`Góp ý #${issue.number} đã hoàn thành`)
    expect(await notifs('handler')).toHaveLength(0)
    expect(await notifs('ceo')).toHaveLength(0)

    // 4. Author closes/reopens own pending issue -> author does NOT self-notify
    await clearNotifs()
    await as('anna')
    const pend = await create({ title: 'Tự đóng' })
    await clearNotifs()
    await t.client.post(`${B}/${pend.uuid}/actions/`, { action: 'close' })
    await t.client.post(`${B}/${pend.uuid}/actions/`, { action: 'reopen' })
    expect(await notifs('anna')).toHaveLength(0)

    // 5. Comment (issue reopened: a closed one takes none, ADR 20261225-gop-y-dong-va-xin-mo-lai) -> author + prior commenters, deduplicated, excluding commenter; image-only -> 'Đã gửi ảnh'
    await as('ceo')
    expect((await t.client.post(`${B}/${issue.uuid}/actions/`, { action: 'reopen' })).status).toBe(200)
    await clearNotifs()
    await as('bob')
    await t.client.post(`${B}/${issue.uuid}/comments/`, { body: 'Mình cũng gặp' })
    expect(await notifs('anna')).toHaveLength(1)
    expect((await notifs('anna'))[0].body).toBe('Mình cũng gặp')
    expect(await notifs('bob')).toHaveLength(0)

    await clearNotifs()
    await as('prob')
    const mc = multipart({ body: '' }, [{ name: 'img.png', data: PNG_BYTES, type: 'image/png' }])
    await t.client.post(`${B}/${issue.uuid}/comments/`, mc.body, mc.headers)
    expect(await notifs('anna')).toHaveLength(1)
    expect((await notifs('anna'))[0].body).toBe('Đã gửi ảnh')
    expect(await notifs('bob')).toHaveLength(1)
    expect(await notifs('prob')).toHaveLength(0)

    // 6. Reject -> author with reason in body
    await clearNotifs()
    await as('anna')
    const i2 = await create({ title: 'Đề xuất 2' })
    await clearNotifs()
    await as('ceo')
    await t.client.post(`${B}/${i2.uuid}/actions/`, { action: 'reject', reason: 'Không phù hợp' })
    expect(await notifs('anna')).toHaveLength(1)
    expect((await notifs('anna'))[0].body).toContain('Không phù hợp')
  })

  it('hides pending/rejected issues (404) from outsiders and handler-only, and scopes list counts and non-public comment notifications', async () => {
    await as('anna')
    const mp = multipart({ kind: 'bug', title: 'Chưa duyệt', body: 'Chi tiết' }, [{ name: 's.png', data: PNG_BYTES, type: 'image/png' }])
    const pendingIssue = (await t.client.post(`${B}/`, mp.body, mp.headers)).json
    const attUrl = pendingIssue.attachments[0].url

    const pendingClosed = await create({ title: 'Tự đóng khi chờ duyệt' })
    await t.client.post(`${B}/${pendingClosed.uuid}/actions/`, { action: 'close' })

    const rejectedIssue = await create({ title: 'Bị từ chối' })
    await as('ceo')
    await t.client.post(`${B}/${rejectedIssue.uuid}/actions/`, { action: 'reject', reason: 'Không làm' })

    // Outsider (bob) and handler-only get 404 everywhere and see 0 counts
    for (const k of ['bob', 'handler']) {
      await as(k)
      const openList = await t.client.get(`${B}/?state=open`)
      expect(openList.json.open_count).toBe(0)
      expect(openList.json.closed_count).toBe(0)
      expect(openList.json.results).toHaveLength(0)

      for (const id of [pendingIssue.uuid, pendingClosed.uuid, rejectedIssue.uuid]) {
        expect((await t.client.get(`${B}/${id}/`)).status, `${k} detail`).toBe(404)
        expect((await t.client.post(`${B}/${id}/comments/`, { body: 'hi' })).status, `${k} comment`).toBe(404)
        expect((await t.client.post(`${B}/${id}/actions/`, { action: 'close' })).status, `${k} action`).toBe(404)
        expect((await t.client.post(`${B}/${id}/vote/`, { voted: true })).status, `${k} vote`).toBe(404)
      }
      expect((await t.client.get(attUrl)).status, `${k} attachment`).toBe(404)
    }

    // Author and reviewer see pending/rejected; non-public comment notifies only author/reviewer
    await as('anna')
    expect((await t.client.get(`${B}/${pendingIssue.uuid}/`)).status).toBe(200)
    expect((await t.client.get(`${B}/${rejectedIssue.uuid}/`)).status).toBe(200)

    // Non-public comment: reviewer comments -> author notified; author replies -> reviewer (in priorCommenters) notified
    await t.db.query('DELETE FROM dashboard_domain_notification')
    await as('ceo')
    await t.client.post(`${B}/${pendingIssue.uuid}/comments/`, { body: 'Cần thêm thông tin' })
    expect((await t.db.query('SELECT recipient_id FROM dashboard_domain_notification WHERE target_uuid = $1', [pendingIssue.uuid])).rows.map(r => r.recipient_id)).toEqual([emp.anna])

    await t.db.query('DELETE FROM dashboard_domain_notification')
    await as('anna')
    await t.client.post(`${B}/${pendingIssue.uuid}/comments/`, { body: 'Nhờ duyệt' })
    expect((await t.db.query('SELECT recipient_id FROM dashboard_domain_notification WHERE target_uuid = $1', [pendingIssue.uuid])).rows.map(r => r.recipient_id)).toEqual([emp.ceo])

    // Once approved, everyone sees it and can download attachment
    await as('ceo')
    await t.client.post(`${B}/${pendingIssue.uuid}/actions/`, { action: 'approve' })
    await as('bob')
    expect((await t.client.get(`${B}/${pendingIssue.uuid}/`)).status).toBe(200)
    expect((await t.client.get(attUrl)).status).toBe(200)
  })

  it('purges rejected issues older than 7 days (with comments, votes, attachments, files) while keeping recent, reopened, and done issues', async () => {
    await as('anna')
    const m = multipart({ kind: 'bug', title: 'Từ chối cũ', body: 'Xóa' }, [{ name: 'old.png', data: PNG_BYTES, type: 'image/png' }])
    const oldRej = (await t.client.post(`${B}/`, m.body, m.headers)).json
    const keyRow = (await t.db.query<{ storage_key: string }>('SELECT storage_key FROM feedback_domain_attachment WHERE issue_id = $1', [oldRej.uuid])).rows[0]
    const filePath = join(settings().MEDIA_ROOT, keyRow.storage_key)
    expect(existsSync(filePath)).toBe(true)

    const recentRej = await create({ title: 'Từ chối 6 ngày' })
    const reopenedRej = await create({ title: 'Từ chối rồi mở lại' })
    const oldDone = await create({ title: 'Đã xong 10 ngày' })

    await as('ceo')
    await t.client.post(`${B}/${oldRej.uuid}/actions/`, { action: 'reject', reason: 'Cũ' })
    await t.client.post(`${B}/${recentRej.uuid}/actions/`, { action: 'reject', reason: 'Mới' })
    await t.client.post(`${B}/${reopenedRej.uuid}/actions/`, { action: 'reject', reason: 'Mở lại' })
    await t.client.post(`${B}/${reopenedRej.uuid}/actions/`, { action: 'reopen' })
    await t.client.post(`${B}/${oldDone.uuid}/actions/`, { action: 'approve' })
    await as('handler')
    await t.client.post(`${B}/${oldDone.uuid}/actions/`, { action: 'start' })
    await t.client.post(`${B}/${oldDone.uuid}/actions/`, { action: 'done' })
    await as('ceo')
    await t.client.post(`${B}/${oldDone.uuid}/actions/`, { action: 'close' })

    await t.db.query(`UPDATE feedback_domain_issue SET closed_at = now() - interval '8 days' WHERE uuid = $1`, [oldRej.uuid])
    await t.db.query(`UPDATE feedback_domain_issue SET closed_at = now() - interval '6 days' WHERE uuid = $1`, [recentRej.uuid])
    await t.db.query(`UPDATE feedback_domain_issue SET closed_at = now() - interval '10 days' WHERE uuid = $1`, [oldDone.uuid])

    await as('ceo')
    await t.client.get(`${B}/?state=closed`)

    const exists = async (id: string) => (await t.db.query('SELECT 1 FROM feedback_domain_issue WHERE uuid = $1', [id])).rows.length > 0
    expect(await exists(oldRej.uuid)).toBe(false)
    expect((await t.db.query('SELECT 1 FROM feedback_domain_comment WHERE issue_id = $1', [oldRej.uuid])).rows).toHaveLength(0)
    expect((await t.db.query('SELECT 1 FROM feedback_domain_attachment WHERE issue_id = $1', [oldRej.uuid])).rows).toHaveLength(0)
    expect(existsSync(filePath)).toBe(false)

    expect(await exists(recentRej.uuid)).toBe(true)
    expect(await exists(reopenedRej.uuid)).toBe(true)
    expect(await exists(oldDone.uuid)).toBe(true)
  })

  it('supports one-level comment replies, validation, visibility, and deduplicated reply notifications', async () => {
    await as('anna')
    const pending = await create({ title: 'Chờ duyệt' })
    const pub = await create({ title: 'Công khai' })
    await as('ceo')
    await t.client.post(`${B}/${pub.uuid}/actions/`, { action: 'approve' })

    // Non-viewer on pending issue gets 404 even with invalid parent
    await as('bob')
    expect((await t.client.post(`${B}/${pending.uuid}/comments/`, { body: 'x', parent: 'not-a-uuid' })).status).toBe(404)

    // Root comment on public issue by bob
    const rootRes = await t.client.post(`${B}/${pub.uuid}/comments/`, { body: 'Bình luận gốc' })
    expect(rootRes.status).toBe(200)
    expect(rootRes.json.parent).toBeNull()

    // Invalid parent cases -> 400
    await as('anna')
    const otherRoot = (await t.client.post(`${B}/${pending.uuid}/comments/`, { body: 'Khác' })).json
    const pubDetail = (await t.client.get(`${B}/${pub.uuid}/`)).json
    const historyRow = pubDetail.comments.find((c: any) => c.action !== '')
    expect((await t.client.post(`${B}/${pub.uuid}/comments/`, { body: 'x', parent: 'not-a-uuid' })).status).toBe(400)
    expect((await t.client.post(`${B}/${pub.uuid}/comments/`, { body: 'x', parent: otherRoot.uuid })).status).toBe(400)
    expect((await t.client.post(`${B}/${pub.uuid}/comments/`, { body: 'x', parent: historyRow.uuid })).status).toBe(400)

    // Reply to root comment (prob replies to bob; issue author is anna)
    await t.db.query('DELETE FROM dashboard_domain_notification')
    await as('prob')
    const r1 = await t.client.post(`${B}/${pub.uuid}/comments/`, { body: 'Trả lời Bob', parent: rootRes.json.uuid })
    expect(r1.status).toBe(200)
    expect(r1.json.parent).toBe(rootRes.json.uuid)

    const notifsFor = async (empId: string) =>
      (await t.db.query<{ title: string }>('SELECT title FROM dashboard_domain_notification WHERE recipient_id = $1 ORDER BY created_at', [empId])).rows.map(r => r.title)

    // Bob gets reply notification ONLY (not 'Bình luận mới'); Anna gets 'Bình luận mới'; Prob gets none
    expect(await notifsFor(emp.bob)).toEqual([`Có người trả lời bình luận của bạn ở góp ý #${pub.number}`])
    expect(await notifsFor(emp.anna)).toEqual([`Bình luận mới ở góp ý #${pub.number}`])
    expect(await notifsFor(emp.prob)).toEqual([])

    // Reply to reply (handler replies to prob's reply) -> parent flattened to rootRes.json.uuid
    await t.db.query('DELETE FROM dashboard_domain_notification')
    await as('handler')
    const r2 = await t.client.post(`${B}/${pub.uuid}/comments/`, { body: 'Trả lời Prob', parent: r1.json.uuid })
    expect(r2.status).toBe(200)
    expect(r2.json.parent).toBe(rootRes.json.uuid)

    expect(await notifsFor(emp.prob)).toEqual([`Có người trả lời bình luận của bạn ở góp ý #${pub.number}`])
    expect(await notifsFor(emp.bob)).toEqual([`Bình luận mới ở góp ý #${pub.number}`])
    expect(await notifsFor(emp.anna)).toEqual([`Bình luận mới ở góp ý #${pub.number}`])

    // Detail returns parent on all comments
    const finalDetail = (await t.client.get(`${B}/${pub.uuid}/`)).json
    const byId = Object.fromEntries(finalDetail.comments.map((c: any) => [c.uuid, c]))
    expect(byId[rootRes.json.uuid].parent).toBeNull()
    expect(byId[r1.json.uuid].parent).toBe(rootRes.json.uuid)
    expect(byId[r2.json.uuid].parent).toBe(rootRes.json.uuid)
  })
})
