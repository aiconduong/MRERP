// ADR-0184: phone notifications. Apple / Google are stubbed; the messages are really encrypted and opened here.
import { createDecipheriv, createECDH, createHmac, createPublicKey, randomBytes, verify } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { notify } from '../dashboard_domain/services.js'
import { type TestApp, erpTestApp, makeEmployee, makeUser } from '../platform/testing.js'
import { group_of, send_pending, server_key } from './service.js'
import { register } from './views.js'
import { areDeviceKeys, b64, encrypt, isPushEndpoint, unb64 } from './webpush.js'

const P = '/api/v1/settings/me/push/'
const hmac = (k: Buffer, ...d: Buffer[]) => createHmac('sha256', k).update(Buffer.concat(d)).digest()
/** What the phone does with a message (RFC 8291, receiving side). */
function open(body: Buffer, phone: ReturnType<typeof createECDH>, auth: Buffer): any {
  const salt = body.subarray(0, 16), len = body[20], server = body.subarray(21, 21 + len), sealed = body.subarray(21 + len), one = Buffer.from([1])
  const prk = hmac(salt, hmac(hmac(auth, phone.computeSecret(server)), Buffer.from('WebPush: info\0'), phone.getPublicKey(), server, one))
  const d = createDecipheriv('aes-128-gcm', hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0'), one).subarray(0, 16), hmac(prk, Buffer.from('Content-Encoding: nonce\0'), one).subarray(0, 12))
  d.setAuthTag(sealed.subarray(-16))
  const plain = Buffer.concat([d.update(sealed.subarray(0, -16)), d.final()])
  expect(plain.at(-1)).toBe(2)
  return JSON.parse(plain.subarray(0, -1).toString('utf8'))
}
function phone(name: string) {
  const ecdh = createECDH('prime256v1'); ecdh.generateKeys(); const auth = randomBytes(16)
  return { ecdh, auth, body: { endpoint: `https://web.push.apple.com/${name}`, p256dh: b64(ecdh.getPublicKey()), auth: b64(auth) } }
}

describe('web push messages', () => {
  it('encrypts exactly as the RFC 8291 example', () => {
    const out = encrypt(Buffer.from('When I grow up, I want to be a watermelon'), 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', 'BTBZMqHH6r4Tts7J_aSIgg',
      { privateKey: unb64('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'), salt: unb64('DGv6ra1nlYgDCS1FRnbzlw') })
    expect(b64(out)).toBe('DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN')
  })
  it('only ever calls the real push services', () => {
    for (const ok of ['https://web.push.apple.com/a', 'https://fcm.googleapis.com/fcm/send/a', 'https://updates.push.services.mozilla.com/wpush/v2/a', 'https://sg2p.notify.windows.com/w/?token=a']) expect(isPushEndpoint(ok), ok).toBe(true)
    for (const bad of ['http://web.push.apple.com/a', 'https://127.0.0.1/a', 'https://web.push.apple.com.evil.vn/a', 'https://evilpush.apple.com/a', 'https://web.push.apple.com:8443/a', 'https://a@fcm.googleapis.com/a', 'https://db:5432/', 'x', '']) expect(isPushEndpoint(bad), bad).toBe(false)
    expect(areDeviceKeys(phone('a').body.p256dh, phone('a').body.auth)).toBe(true)
    expect(areDeviceKeys(b64(Buffer.alloc(65, 4)), phone('a').body.auth)).toBe(false)
  })
  it('puts every kind in the group the person sees', () => {
    const g = (kind: string, target_type = 'x') => group_of({ kind, target_type })
    expect([g('leave'), g('approval'), g('attendance'), g('task'), g('calendar'), g('report'), g('feed'), g('reward', 'star_gift'), g('reward', 'reward_redemption'), g('document'), g('account')])
      .toEqual(['requests', 'requests', 'clock', 'work', 'work', 'work', 'feed', 'feed', 'requests', 'docs', null])
  })
})

describe('push_domain', () => {
  let t: TestApp, an: { id: number; uuid: string }, binh: { id: number; uuid: string }
  let sent: { url: string; init: any }[], answer: (n: number) => number
  const person = async (code: string) => { const id = await makeUser(t.db, { username: code, password: 'x', groups: ['People Staff'] }); return { id, uuid: await makeEmployee(t.db, { code, userId: id }) } }
  const tell = (to: { uuid: string }, over: Record<string, unknown> = {}) => t.run(() => notify({ recipient: to, kind: 'leave', title: 'Đơn nghỉ chờ bạn duyệt', body: 'Lê Minh An xin nghỉ 24/12', target_type: 'leave', ...over }))
  const send = () => t.run(() => send_pending())
  const devices = async () => (await t.db.query<any>('SELECT * FROM push_domain_device ORDER BY endpoint')).rows
  beforeEach(async () => {
    t = await erpTestApp([register], { config: { extra: { MRERP_CSRF_TRUSTED_ORIGINS: 'http://localhost,https://erp.test' } } })
    an = await person('MRE901'); binh = await person('MRE902')
    sent = []; answer = () => 201
    t.rt.fetch = (async (url: any, init: any) => { sent.push({ url: String(url), init }); const s = answer(sent.length); if (!s) throw new Error('network'); return new Response(null, { status: s }) }) as any
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => { vi.restoreAllMocks() })
  const turnOn = async (who: { id: number }, p: ReturnType<typeof phone>) => { await t.client.login(who.id); expect((await t.client.post(`${P}device/`, p.body)).status).toBe(200) }

  it('sends to the right phone once, readable only there, signed by the server key', async () => {
    const a = phone('a')
    await tell(an) // before the phone was switched on: stays in the bell
    await turnOn(an, a)
    const n = (await tell(an))!
    await tell(binh)
    expect(await send()).toBe(1)
    expect(sent).toHaveLength(1)
    expect(sent[0].url).toBe('https://web.push.apple.com/a')
    expect(open(Buffer.from(sent[0].init.body), a.ecdh, a.auth)).toEqual({ uuid: n.uuid, title: 'Đơn nghỉ chờ bạn duyệt', body: 'Lê Minh An xin nghỉ 24/12' })
    const [, token, k] = /^vapid t=([^,]+), k=(.+)$/.exec(sent[0].init.headers.Authorization)!
    const pub = (await t.client.get(P)).json.public_key
    expect(k).toBe(pub)
    const [h, p, s] = token.split('.'), raw = unb64(pub)
    expect(verify('sha256', Buffer.from(`${h}.${p}`), { key: createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64(raw.subarray(1, 33)), y: b64(raw.subarray(33)) }, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, unb64(s))).toBe(true)
    expect(JSON.parse(unb64(p).toString())).toMatchObject({ aud: 'https://web.push.apple.com', sub: 'https://erp.test' })
    expect(await send()).toBe(0)
    expect(sent).toHaveLength(1)
  })

  it('keeps one server key, with its secret part sealed', async () => {
    const [x, y] = await Promise.all([t.run(server_key), t.run(server_key)])
    expect(x).toEqual(y)
    expect(JSON.stringify((await t.db.query('SELECT * FROM push_domain_key')).rows)).not.toContain('PRIVATE KEY')
    await t.db.query("UPDATE push_domain_key SET private_key_sealed = 'AAAA'") // MRERP_SECRET_KEY was changed
    expect((await t.run(server_key)).publicKey).not.toBe(x.publicKey)
  })

  it('follows the choices of each person; feed and documents start off', async () => {
    await turnOn(an, phone('a'))
    expect((await t.client.get(P)).json.groups).toEqual(['requests', 'clock', 'work'])
    await tell(an, { kind: 'feed', target_type: 'post' }); await tell(an, { kind: 'document', target_type: 'doc' })
    expect(await send()).toBe(0)
    expect((await t.client.put(P, { groups: ['feed'] })).json).toEqual({ groups: ['feed'] })
    await tell(an, { kind: 'feed', target_type: 'post' }); await tell(an); await tell(an, { kind: 'account', target_type: 'profile' })
    expect(await send()).toBe(2) // feed + account
    expect((await t.client.put(P, { groups: [] })).json).toEqual({ groups: [] })
    await tell(an)
    expect(await send()).toBe(0)
    for (const groups of [['x'], 'feed', null, [1]]) expect((await t.client.put(P, { groups })).status).toBe(400)
  })

  it('being named (@) reaches the phone even with Bảng tin off, unless social notifications are off', async () => {
    const a = phone('an')
    await t.client.login(an.id); await t.client.post(`${P}device/`, a.body)
    const named = (key: string) => tell(an, { kind: 'feed', target_type: 'post', title: 'Bình đã nhắc tên bạn trong một bình luận', deduplication_key: `feed-mention:${key}:${an.uuid}` })
    await named('c1'); await tell(an, { kind: 'feed', target_type: 'post', title: 'Có phản hồi mới trên Bảng tin', deduplication_key: 'feed-comment:c2' })
    expect(await send()).toBe(1)
    expect(open(Buffer.from(sent[0].init.body), a.ecdh, a.auth).title).toBe('Bình đã nhắc tên bạn trong một bình luận')
    await t.client.put(P, { groups: [] }); await named('c3')
    expect(await send()).toBe(1)
    await t.db.query('UPDATE preferences_domain_notificationpreference SET social_notifications_enabled = false WHERE employee_id = $1', [an.uuid]); await named('c4')
    expect(await send()).toBe(0)
  })

  it('stops for a locked account, someone who left, a changed password, and a phone switched off', async () => {
    const a = phone('a')
    await turnOn(an, a)
    const quiet = async (sql: string, undo: string) => { await t.db.query(sql); await tell(an); expect(await send(), sql).toBe(0); await t.db.query(undo) }
    await quiet(`UPDATE auth_user SET is_active = false WHERE id = ${an.id}`, `UPDATE auth_user SET is_active = true WHERE id = ${an.id}`)
    await quiet(`UPDATE people_domain_employee SET employment_status = 'resigned' WHERE uuid = '${an.uuid}'`, `UPDATE people_domain_employee SET employment_status = 'official' WHERE uuid = '${an.uuid}'`)
    await t.db.query("UPDATE auth_user SET password = password || 'x' WHERE id = $1", [an.id])
    await tell(an)
    expect(await send()).toBe(0)
    await turnOn(an, a) // opened again with the new password
    await tell(an)
    expect(await send()).toBe(1)
    await t.client.login(binh.id)
    await t.client.post(`${P}device/remove/`, { endpoint: a.body.endpoint })
    expect(await devices()).toHaveLength(1) // not Bình's phone to switch off
    await t.client.login(an.id)
    await t.client.post(`${P}device/remove/`, { endpoint: a.body.endpoint })
    expect(await devices()).toHaveLength(0)
  })

  it('a phone signed in as someone else moves to that person', async () => {
    const a = phone('a')
    await turnOn(an, a)
    await tell(binh)
    await turnOn(binh, a)
    await tell(an)
    expect(await send()).toBe(0)
    await tell(binh)
    expect(await send()).toBe(1)
    expect((await devices()).map(d => d.employee_id)).toEqual([binh.uuid])
  })

  it('forgets a phone that is gone, tries a failure once more, and never blocks the others', async () => {
    await turnOn(an, phone('a')); await turnOn(binh, phone('b'))
    answer = () => 410
    await tell(an); await send()
    expect((await devices()).map(d => d.employee_id)).toEqual([binh.uuid])
    sent = []; answer = n => (n === 1 ? 0 : 201)
    await tell(binh); await send()
    expect(sent).toHaveLength(2)
    sent = []; answer = () => 403
    await tell(binh); await send()
    expect(sent).toHaveLength(1)
    expect(await devices()).toHaveLength(1)
  })

  it('leaves notifications of an outage, and those already read, in the bell', async () => {
    await turnOn(an, phone('a'))
    await t.db.query("UPDATE push_domain_device SET created_at = now() - interval '1 day'")
    const old = (await tell(an))!, read = (await tell(an))!
    await t.db.query("UPDATE dashboard_domain_notification SET created_at = now() - interval '11 minutes' WHERE uuid = $1", [old.uuid])
    await t.db.query('UPDATE dashboard_domain_notification SET read_at = now() WHERE uuid = $1', [read.uuid])
    expect(await send()).toBe(0)
  })

  it('refuses strangers, other addresses and bad keys; keeps the ten newest phones', async () => {
    const a = phone('a')
    for (const r of [await t.client.get(P), await t.client.post(`${P}device/`, a.body), await t.client.put(P, { groups: [] })]) expect(r.status).toBe(403)
    await t.client.login(an.id)
    for (const bad of [{ ...a.body, endpoint: 'https://10.0.0.5/x' }, { ...a.body, p256dh: 'x' }, { ...a.body, auth: '' }, {}]) expect((await t.client.post(`${P}device/`, bad)).status).toBe(400)
    for (let i = 0; i < 12; i++) await turnOn(an, phone(`p${String(i).padStart(2, '0')}`))
    const left = await devices()
    expect(left).toHaveLength(10)
    expect(left[0].endpoint).toContain('p02')
    await t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [an.id])
    expect((await t.client.post(`${P}device/`, a.body)).status).toBe(403)
  })
})
