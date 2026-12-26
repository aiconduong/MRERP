// ADR-0154: "Chấm công" + "Duyệt chấm công" copied from work.mrecom.vn (routes/attendance-clock.js), mounted at
// /api/v1/attendance-clock/. Same layers (office wifi by public IP, one registered phone per person, passkey Face ID /
// fingerprint, selfie), same review rules, same JSON. ERP differences: people are ERP employees (uuid); HR = CEO rank,
// superuser or the HR capability; Leaders read the "Hôm nay" list of their own Teams only (no review, no photos, no
// device actions); the list is active employees from `required_from_code` (MRE003) up; the first in / last out of a
// day is written to the month attendance (leave_domain_attendancerecord) in a per-month "phone" import batch, never
// over a day that came from an HR Excel file; selfies are kept in the database and dropped after 90 days.
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { type Ctx, type ViewDef, apiError, atomic, currentDb, defineView, notFound, permissionDenied, rawResponse, respond } from '@mrerp/core'
import { settings } from '../config/settings.js'
import { notify_many } from '../dashboard_domain/services.js'
import { companyEffect, hasGroup, loadCompanyDays } from '../leave_domain/company_days.js'
import { mark_credit, mark_flags, timing } from '../leave_domain/hr_month_parser.js'
import { workdays as leaveWorkdays } from '../leave_domain/periods.js'
import { type RemotePart, remoteDays, remoteHalf, remoteOn } from '../leave_domain/remote.js'
import { get_actor_employee, not_admin_sql } from '../people_domain/access.js'
import { title_sql } from '../people_domain/job_titles.js'
import type { Employee } from '../people_domain/models.js'
import { explicit_permission_sql } from '../people_domain/roles.js'
import { LATE_FINE_START, fine_for, late_fine_step } from './late_fine.js'
import { CARRY_POLICY, leaveOpening } from './leave_balance.js'
import * as WA from './webauthn.js'

export const PREFIX = '/api/v1/attendance-clock/'
export const HR_CAPABILITY = 'people_domain.view_hr_detail'
export const PHONE_BATCH = 'phone-clock-'
export const PHONE_BATCH_NAME = 'Chấm công điện thoại'
const CONSENT_VERSION = 'v1-2026-11'
const CONSENT_TEXT = 'Tôi đồng ý cho công ty ghi nhận ảnh chụp khuôn mặt, vị trí, mã thiết bị và địa chỉ mạng của tôi mỗi lần chấm công, chỉ để quản lý giờ làm việc. Ảnh chỉ HR và CEO xem được và được xoá sau 90 ngày.'
const PHOTO_RETENTION_DAYS = 90
const MOBILE_UA = /Android|iPhone|iPad|iPod|Mobile/i
const DEVICE_COOKIE = 'att_dev'
export const FLAG_TEXT: Record<string, string> = {
  duplicate_in: 'Chấm vào nhiều lần trong ngày', out_without_in: 'Chấm ra nhưng chưa chấm vào', photo_stale: 'Ảnh chụp không khớp thời điểm',
  fp_changed: 'Cấu hình máy khác với lúc đăng ký', cookie_mismatch: 'Mã thiết bị trong trình duyệt không khớp', remote: 'Làm việc remote', wifi_only: 'HR cho chấm bằng wifi',
  other_device: 'Chấm bằng máy đã đăng ký cho người khác', // events before ADR-0180
}
/** Flags that are information only (never put a punch in the review queue). */
const INFO_FLAGS = new Set(['remote', 'wifi_only'])

const db = () => currentDb()
const bad = (message: string, status = 400) => apiError(status, message, status === 400 ? 'validation_error' : undefined)
const msg = (status: number, message: string) => respond(status, { message, detail: message })

// ---------------------------------------------------------------- time, network, device helpers
const VN = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
export const vnParts = (d: Date) => { const p = Object.fromEntries(VN.formatToParts(d).map(x => [x.type, x.value])); return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}:${p.second}` } }
const sha = (t: string | Buffer) => createHash('sha256').update(t).digest('hex')
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export function clientIp(ctx: Ctx): string {
  const raw = settings().TRUST_PROXY_HEADERS ? (ctx.headers['x-real-ip'] ?? ctx.req.ip ?? '') : (ctx.req.ip ?? '')
  return String(raw).trim().replace(/^::ffff:/, '')
}
const normIp = (ip: string) => {
  const c = ip.toLowerCase()
  if (!c.includes(':')) return c
  const [head, tail] = c.split('::'); const h = head ? head.split(':') : [], t = tail ? tail.split(':') : []
  const mid = c.includes('::') ? Array(Math.max(0, 8 - h.length - t.length)).fill('0') : []
  return [...h, ...mid, ...t].map(x => x.padStart(4, '0')).join(':')
}
/** IPv4: the exact address; IPv6: the network prefix (first 4 groups). */
const ipEntryFor = (ip: string) => { const n = normIp(ip); return n.includes(':') ? n.split(':').slice(0, 4).join(':') + ':' : n }
/** A network HR may save: one IPv4 address, an IPv4 prefix ending with a dot (1–3 parts), or an IPv6 prefix ending with ':'. */
export function validEntry(raw: string): string | null {
  const e = raw.trim().toLowerCase()
  const oct = (x: string) => /^\d{1,3}$/.test(x) && Number(x) <= 255
  if (/^[\d.]+$/.test(e)) {
    const parts = e.endsWith('.') ? e.slice(0, -1).split('.') : e.split('.')
    return parts.every(oct) && (e.endsWith('.') ? parts.length >= 1 && parts.length <= 3 : parts.length === 4) ? e : null
  }
  return /^[0-9a-f]{1,4}(:[0-9a-f]{1,4}){1,7}:$/.test(e) ? e : null
}
function ipAllowed(ip: string, prefixes: string) {
  const list = prefixes.split(',').map(x => x.trim().toLowerCase()).filter(Boolean)
  const n = normIp(ip), raw = ip.toLowerCase()
  // IPv4: the exact address, or a prefix written with its final dot ("113.0.0."); "113.0.0.1" does not admit 113.0.0.12
  const match = (p: string) => (p.includes(':') ? n === p || n.startsWith(p) || raw === p || raw.startsWith(p) : p.endsWith('.') ? raw.startsWith(p) : raw === p)
  return { configured: list.length > 0, ok: list.some(match) }
}
// Exits of iCloud Private Relay (every range in Apple's list mask-api.icloud.com/egress-ip-ranges.csv, 22/12/2026); 104.28 is also Cloudflare 1.1.1.1 / WARP.
const HIDDEN_NETS = ['104.28.', '140.248.', '146.75.', '172.224.', '172.225.', '172.226.', '2606:54c0:', '2606:54c3:', '2a02:26f7:', '2a04:4e41:', '2a09:bac2:', '2a09:bac3:']
/** The phone hides its own address, so the office network cannot be recognised. Only words on the screen: it never lets anyone clock in. */
export const hidesAddress = (ip: string) => HIDDEN_NETS.some(p => normIp(ip).startsWith(p))
/** "SM-A125F · Android Chrome": the model comes from the browser (Android Chrome gives it; iPhone does not), checked. */
export const deviceLabel = (ua: string, model?: unknown) => {
  const os = /iPhone|iPad|iOS/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : 'Khác'
  const br = /CriOS|Chrome/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : /Firefox/.test(ua) ? 'Firefox' : ''
  const m = typeof model === 'string' ? model.trim() : ''
  const base = `${os} ${br}`.trim()
  return /^[\w .+()-]{2,40}$/.test(m) && m.toLowerCase() !== os.toLowerCase() ? `${m} · ${base}` : base
}
/** How the phone unlocks its key (WebAuthn does not say which one was used): iPhone Face ID / Touch ID, Android fingerprint / screen lock. */
const methodOf = (label: string | null) => (!label ? null : /iPhone/.test(label) ? 'ios' : /Android/.test(label) ? 'android' : 'other')
const ua = (ctx: Ctx) => String(ctx.headers['user-agent'] ?? '').slice(0, 300)
const getCookie = (ctx: Ctx, name: string) => { const m = new RegExp('(?:^|; )' + name + '=([^;]*)').exec(ctx.headers.cookie ?? ''); return m ? decodeURIComponent(m[1]) : null }
const fpHashOf = (fp: any) => (fp && typeof fp === 'object' ? sha(['sw', 'sh', 'dpr', 'tz', 'hc', 'gpu', 'plat', 'tp'].map(k => String(fp[k] ?? '')).join('|')) : null)
const DEVICE_ID_RE = /^[A-Za-z0-9-]{16,64}$/
function readPhoto(data: unknown): Buffer | null {
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(data ?? ''))
  if (!m) return null
  const buf = Buffer.from(m[1], 'base64')
  return buf.length < 3000 || buf.length > 600 * 1024 || buf[0] !== 0xFF || buf[1] !== 0xD8 ? null : buf
}

/** WebAuthn relying party: the request host when it is a configured one (MRERP_WEBAUTHN_RP_IDS) or localhost. */
function rpOf(ctx: Ctx): string | null {
  const h = String(ctx.host ?? '').split(':')[0].toLowerCase()
  const allowed = String(process.env.MRERP_WEBAUTHN_RP_IDS ?? 'mrecom.vn,dev.mrecom.vn').split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
  return h === 'localhost' || allowed.includes(h) ? h : null
}
function originOf(ctx: Ctx): string | null {
  try { const o = new URL(ctx.headers.origin ?? ''); return o.hostname === rpOf(ctx) ? o.origin : null } catch { return null }
}

// ---------------------------------------------------------------- settings, roles, scope
interface Office { ip_prefixes: string; quick_mode: boolean; selfie_required: boolean; required_from_code: string; work_start: string; work_end: string; late_grace: number; pm_start: string; am_end: string; updated_at: string }
const office = async () => (await db().query<Office>('SELECT * FROM clock_domain_office WHERE id = 1')).rows[0]
  ?? { ip_prefixes: '', quick_mode: true, selfie_required: true, required_from_code: 'MRE003', work_start: '08:00', work_end: '17:30', late_grace: 3, pm_start: '13:30', am_end: '12:00', updated_at: '' }
/** ERP code order MRE0, MRE001 … MRE104: by the number, not the text (MRE99 would sort after MRE100 as text). */
export const cmpCode = (a: string, b: string) => {
  const n = (c: string) => { const m = /(\d+)$/.exec(c ?? ''); return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER }
  return n(a) - n(b) || String(a ?? '').localeCompare(String(b ?? ''))
}
const toMin = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5))
/** One shift rule for Hôm nay, Lịch sử and Bảng công: late after vào ca + cho phép muộn, early before hết ca;
 *  in after hết ca sáng = morning off (late from vào ca chiều + cho phép muộn), out before vào ca chiều = afternoon off. */
export const shiftRule = (c: Pick<Office, 'work_start' | 'work_end' | 'late_grace'> & Partial<Pick<Office, 'pm_start' | 'am_end'>>) => {
  const grace = Number(c.late_grace ?? 3), pm = toMin(c.pm_start || '13:30')
  return { late_after: toMin(c.work_start) + grace, early_before: toMin(c.work_end), am_end: toMin(c.am_end || '12:00'), pm_start: pm, pm_late_after: pm + grace }
}
/** Công of a phone day: half when a half is off, none when both are (in after hết ca sáng and out before vào ca chiều). */
export const dayWorkdays = (off: string | null | undefined) => off === 'both' ? 0 : off ? 0.5 : 1

const isReviewer = (ctx: Ctx, e: Employee) => e.rank === 'ceo' || !!(ctx.user as any).is_superuser || ctx.user.hasPerm(HR_CAPABILITY)
async function reviewer(ctx: Ctx): Promise<Employee> {
  const e = await get_actor_employee(ctx.user)
  if (!isReviewer(ctx, e)) throw permissionDenied('Chỉ HR và CEO dùng được mục này.')
  return e
}
async function ledTeams(e: Employee): Promise<string[]> {
  return (await db().query<{ team_id: string }>('SELECT team_id FROM people_domain_teamleadership WHERE leader_id = $1', [e.uuid])).rows.map(r => r.team_id)
}

/** Codes from `from` up, same letters (MRE003 → MRE003, MRE010, MRE200; not MRE0, MRE001, MRE002). Blank = everyone. */
export function codeRequired(code: string, from: string): boolean {
  const f = /^([A-Za-z]*)(\d+)$/.exec(from.trim())
  if (!f) return true
  const c = /^([A-Za-z]*)(\d+)$/.exec(code.trim())
  return !!c && c[1].toUpperCase() === f[1].toUpperCase() && Number(c[2]) >= Number(f[2])
}

const ACTIVE = (a = 'e') => `${a}.employment_status IN ('probation', 'official') AND ${not_admin_sql(a)}`
const hasBlocked = async (emp: string) => (await db().query("SELECT 1 FROM clock_domain_device WHERE employee_id = $1 AND status = 'blocked' LIMIT 1", [emp])).rows.length > 0
/** One person's rule: Văn phòng / Remote, and HR's "Chỉ cần wifi" exception (no phone key) while it has not expired.
 *  ADR-0164: a remote day the person confirmed for today counts as Remote for that day; a remote half counts up to vào ca
 *  chiều (morning) or from hết ca sáng (afternoon), so lunch belongs to both halves. */
async function personRule(emp: string, cfg: Pick<Office, 'am_end' | 'pm_start'>): Promise<{ mode: 'office' | 'remote'; half: 'am' | 'pm' | null; wifiOnly: boolean; anyPhone: boolean; until: string | null }> {
  const r = (await db().query<{ work_mode: string; wifi_only: boolean; any_phone: boolean; until: string | null }>(
    "SELECT work_mode, wifi_only, any_phone, to_char(wifi_only_until, 'YYYY-MM-DD') AS until FROM clock_domain_workmode WHERE employee_id = $1", [emp])).rows[0]
  const { date: today, time } = vnParts(new Date()), part = await remoteOn(emp, today), min = toMin(time.slice(0, 5))
  const away = (p: RemotePart | null) => p === 'all' || (p === 'am' && min < toMin(cfg.pm_start || '13:30')) || (p === 'pm' && min >= toMin(cfg.am_end || '12:00'))
  const wifiOnly = !!r?.wifi_only && (!r.until || r.until >= today)
  // ADR-0188: registers a phone without HR, only while "Chỉ cần wifi" lasts and while HR refused none of their phones.
  const anyPhone = wifiOnly && !!r?.any_phone && !await hasBlocked(emp)
  return { mode: r?.work_mode === 'remote' || away(part) ? 'remote' : 'office', half: r?.work_mode === 'remote' ? null : remoteHalf(part), wifiOnly, anyPhone, until: r?.wifi_only ? r.until : null }
}

async function audit(o: { employee?: string | null; date?: string | null; action: string; json?: unknown; reason?: string; by?: Employee | null }) {
  await db().query('INSERT INTO clock_domain_audit (employee_id, date, action, new_json, reason, by_id, by_name) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [o.employee ?? null, o.date ?? null, o.action, JSON.stringify(o.json ?? {}), (o.reason ?? '').slice(0, 300), o.by?.uuid ?? null, o.by ? (o.by.display_name || o.by.employee_code) : 'system'])
}
async function notifyReviewers(title: string, body: string, except?: string) {
  try {
    const r = await db().query<{ uuid: string }>(
      `SELECT e.uuid FROM people_domain_employee e LEFT JOIN auth_user au ON au.id = e.identity_user_id
       WHERE ${ACTIVE()} AND (e.rank = 'ceo' OR ${explicit_permission_sql('au.id', "'people_domain.hr_operations'")})`)
    await notify_many({ recipients: r.rows.filter(x => x.uuid !== except), kind: 'attendance', title, body, target_type: 'attendance_clock' })
  } catch { /* notifications never block a punch */ }
}

// ---------------------------------------------------------------- month attendance (leave_domain_attendancerecord)
const secs = (t: string) => { const [h, m, s] = t.split(':').map(Number); return h * 3600 + m * 60 + (s || 0) }
/** First in / last out of the day (rejected events ignored) → the phone row of the month attendance. Excel days stay. */
export async function recomputeDay(employee: string, date: string, userId: number | null): Promise<void> {
  const evs = (await db().query<{ type: string; local_time: string }>(
    "SELECT type, local_time FROM clock_domain_event WHERE employee_id = $1 AND local_date = $2 AND status <> 'rejected' ORDER BY server_ts, id", [employee, date])).rows
  // an approved "Giải trình quên chấm" gives the in / out the phone never recorded (it wins over a punch of that side)
  const fix = (await db().query<{ time_in: string | null; time_out: string | null }>(
    "SELECT time_in, time_out FROM clock_domain_fix WHERE employee_id = $1 AND date = $2 AND status = 'approved' ORDER BY id DESC LIMIT 1", [employee, date])).rows[0]
  const first = fix?.time_in ? `${fix.time_in}:00` : evs.find(e => e.type === 'in')?.local_time ?? null
  const last = fix?.time_out ? `${fix.time_out}:00` : [...evs].reverse().find(e => e.type === 'out')?.local_time ?? null
  const rec = (await db().query<{ uuid: string; sha256: string }>(
    `SELECT r.uuid, b.sha256 FROM leave_domain_attendancerecord r JOIN leave_domain_attendanceimport b ON b.uuid = r.batch_id
     WHERE r.employee_id = $1 AND r.date = $2`, [employee, date])).rows[0]
  if (rec && !rec.sha256.startsWith(PHONE_BATCH)) return
  if (!first && !last) { if (rec) await db().query('DELETE FROM leave_domain_attendancerecord WHERE uuid = $1', [rec.uuid]); return }
  const month = date.slice(0, 7)
  let batch = (await db().query<{ uuid: string }>('SELECT uuid FROM leave_domain_attendanceimport WHERE sha256 = $1', [PHONE_BATCH + month])).rows[0]?.uuid
  if (!batch) {
    if (userId === null) return
    batch = randomUUID()
    await db().query(`INSERT INTO leave_domain_attendanceimport (created_at, updated_at, uuid, filename, sha256, month, source, baseline, mappings, committed_at, replaced_count, imported_by_id)
      VALUES (now(), now(), $1, $2, $3, $4, $5, '{}', '{}', now(), 0, $6)`, [batch, PHONE_BATCH_NAME, PHONE_BATCH + month, `${month}-01`, JSON.stringify({ kind: 'phone_clock', format: 'phone-clock-v1', employees: [], row_count: 0, errors: [] }), userId])
  }
  const punches = [first, last, null, null, null, null]
  const t = timing(punches, first && last ? '1' : null, shiftRule(await office()))
  const data = {
    date, punches, source: 'phone',
    workdays: first && last ? String(dayWorkdays(t.off)) : null,
    hours: first && last ? (Math.max(0, secs(last) - secs(first)) / 3600).toFixed(2) : null,
    late: t.late_minutes, early: t.early_minutes, overtime1: null, overtime2: null, overtime3: null,
  }
  if (rec) await db().query('UPDATE leave_domain_attendancerecord SET data = $2, batch_id = $3, version = version + 1, updated_at = now() WHERE uuid = $1', [rec.uuid, JSON.stringify(data), batch])
  else await db().query(`INSERT INTO leave_domain_attendancerecord (created_at, updated_at, uuid, date, data, version, batch_id, employee_id)
      VALUES (now(), now(), $1, $2, $3, 0, $4, $5)`, [randomUUID(), date, JSON.stringify(data), batch, employee])
}

// ---------------------------------------------------------------- events
interface EventRow {
  id: string; employee_id: string; type: string; server_ts: string; local_date: string; local_time: string; work_mode: string
  device_row: string | null; device_id: string | null; device_label: string; ip: string; user_agent: string; webauthn: boolean
  photo_sha: string | null; has_photo?: boolean; flags: string[]; status: string; review_note: string | null; prev_hash: string; hash: string
}
const eventCols = (a = '') => `${a}id, ${a}employee_id, ${a}type, ${a}server_ts, to_char(${a}local_date, 'YYYY-MM-DD') AS local_date, ${a}local_time, ${a}work_mode,
  ${a}device_row, ${a}device_id, ${a}device_label, ${a}ip, ${a}user_agent, ${a}webauthn, ${a}photo_sha, ${a}photo IS NOT NULL AS has_photo, ${a}flags, ${a}status,
  ${a}review_note, ${a}prev_hash, ${a}hash`
const EVENT_COLS = eventCols()
const shapeEvent = (e: EventRow) => ({
  id: Number(e.id), type: e.type, local_date: e.local_date, local_time: e.local_time, work_mode: e.work_mode, status: e.status,
  flags: e.flags ?? [], has_photo: !!e.has_photo, distance_m: null, review_note: e.review_note,
})
const eventHash = (prev: string, e: { id: string | number; employee_id: string; type: string; server_ts: string; device_id: string | null; ip: string; photo_sha: string | null; flags: string[] }) =>
  sha([prev, e.id, e.employee_id, e.type, e.server_ts, e.device_id ?? '', e.ip, '', '', e.photo_sha ?? '', JSON.stringify(e.flags)].join('|'))

async function addEvent(o: { emp: string; type: string; mode: string; device: DeviceRow | null; label: string; ip: string; ua: string; webauthn: boolean; fp: string | null; photo: Buffer | null; flags: string[]; status: string }) {
  const at = new Date(), local = vnParts(at), ts = at.toISOString()
  return atomic(async () => {
    await db().query('SELECT pg_advisory_xact_lock(7531549)') // one chain: events are hashed in id order
    const photoSha = o.photo ? sha(o.photo) : null
    const id = (await db().query<{ id: string }>(
      `INSERT INTO clock_domain_event (employee_id, type, server_ts, local_date, local_time, work_mode, device_row, device_id, device_label, ip, user_agent, webauthn, fp_hash, photo, photo_sha, flags, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id`,
      [o.emp, o.type, ts, local.date, local.time, o.mode, o.device?.id ?? null, o.device?.device_id ?? null, o.label, o.ip, o.ua, o.webauthn, o.fp, o.photo, photoSha, JSON.stringify(o.flags), o.status])).rows[0].id
    const prev = (await db().query<{ hash: string }>('SELECT hash FROM clock_domain_event WHERE id < $1 ORDER BY id DESC LIMIT 1', [id])).rows[0]?.hash ?? ''
    const hash = eventHash(prev, { id, employee_id: o.emp, type: o.type, server_ts: ts, device_id: o.device?.device_id ?? null, ip: o.ip, photo_sha: photoSha, flags: o.flags })
    await db().query('UPDATE clock_domain_event SET prev_hash = $2, hash = $3, server_ts = $4 WHERE id = $1', [id, prev, hash, ts])
    return { id, date: local.date }
  })
}

// ---------------------------------------------------------------- devices
interface DeviceRow {
  id: string; employee_id: string; device_id: string; label: string; status: string; first_seen: string; last_seen: string; token_hash: string | null
  fp_hash: string | null; reason: string | null; credential_id: string | null; public_key: string | null; alg: number | null; counter: string; transports: string[]
  passkey_at: string | null; look_ok: boolean
}
const DEVICE_COLS = 'id, employee_id, device_id, label, status, first_seen, last_seen, token_hash, fp_hash, reason, credential_id, public_key, alg, counter, transports, passkey_at, look_ok'
async function deviceByToken(ctx: Ctx): Promise<DeviceRow | undefined> {
  const tok = getCookie(ctx, DEVICE_COOKIE)
  return tok ? (await db().query<DeviceRow>(`SELECT ${DEVICE_COLS} FROM clock_domain_device WHERE token_hash = $1`, [sha(tok)])).rows[0] : undefined
}
/** The actor's device = the one this browser's HttpOnly cookie points at. The browser id (localStorage, copyable) never
 *  identifies a device by itself: it only detects conflicts and `orphan` (an id already registered, but this browser has
 *  no cookie for it; HR resets it). conflict = this browser or id belongs to someone else. */
async function resolveDevice(ctx: Ctx, emp: string, clientId: unknown) {
  const byToken = await deviceByToken(ctx)
  if (byToken && byToken.employee_id !== emp) return { device: null, conflict: true, orphan: false, owner: byToken.employee_id }
  const cid = DEVICE_ID_RE.test(String(clientId ?? '')) ? String(clientId) : null
  const other = cid ? (await db().query<{ employee_id: string }>('SELECT employee_id FROM clock_domain_device WHERE device_id = $1 AND employee_id <> $2 LIMIT 1', [cid, emp])).rows[0] : undefined
  if (other) return { device: null, conflict: true, orphan: false, owner: other.employee_id }
  const byId = cid ? (await db().query<DeviceRow>(`SELECT ${DEVICE_COLS} FROM clock_domain_device WHERE employee_id = $1 AND device_id = $2`, [emp, cid])).rows[0] : undefined
  return { device: byToken ?? null, conflict: false, orphan: !!byId && byId.id !== byToken?.id, owner: null as string | null }
}
/** Marks a challenge used exactly once (two requests racing with the same answer: only one wins). */
async function useChallenge(nonce: string) {
  return (await db().query("UPDATE clock_domain_challenge SET used = true WHERE nonce = $1 AND NOT used RETURNING nonce", [nonce])).rows.length === 1
}
/** What stays the same on one phone in every browser, profile and private tab: system, screen, pixel ratio (+ model when
 *  the browser gives it). Browsers give no hardware number, so two phones of one kind look alike too: HR decides then. */
async function saveLook(ctx: Ctx, deviceRow: string): Promise<boolean> {
  const b = ctx.data ?? {}, fp = b.fp ?? {}, u = ua(ctx)
  const os = /iPhone|iPad|iPod/i.test(u) ? 'ios' : /Android/i.test(u) ? 'android' : 'other'
  const n = [Number(fp.sw), Number(fp.sh), Number(fp.dpr)]
  if (!n.every(x => Number.isFinite(x) && x > 0)) return false
  await db().query('UPDATE clock_domain_device SET look = $2, look_model = COALESCE($3, look_model) WHERE id = $1',
    [deviceRow, sha([os, Math.round(n[0]), Math.round(n[1]), n[2].toFixed(2)].join('|')), String(b.model ?? '').trim().toLowerCase().slice(0, 40) || null])
  return true
}
/** SQL: another employee's registered phone that looks the same as device `a`. */
const TWIN_SQL = `FROM clock_domain_device o JOIN people_domain_employee oe ON oe.uuid = o.employee_id
  WHERE o.look = a.look AND o.employee_id <> a.employee_id AND (o.look_model IS NULL OR a.look_model IS NULL OR o.look_model = a.look_model) ORDER BY o.last_seen DESC LIMIT 1`
/** Wifi without a key (ADR-0180): only the one browser registered to this person counts, so a second tab, a private tab,
 *  another profile or browser on a colleague's phone is refused. Its first use is compared with everybody's phones. */
async function wifiDevice(ctx: Ctx, e: Employee, anyPhone: boolean): Promise<{ dev: DeviceRow } | { error: string }> {
  const { device: dev, conflict, orphan } = await resolveDevice(ctx, e.uuid, ctx.data?.device_id)
  if (conflict) return { error: 'Máy này đã đăng ký cho người khác. Hãy dùng điện thoại của chính bạn.' }
  if (!dev) return { error: orphan ? 'Trình duyệt không còn nhận ra máy này. Nhờ HR "Đặt lại thiết bị".' : 'Trình duyệt này chưa đăng ký. Hãy mở đúng trình duyệt đã đăng ký, không dùng tab ẩn danh.' }
  if (dev.status === 'pending') return { error: 'Thiết bị đang chờ HR duyệt. Bạn chấm công được sau khi được duyệt.' }
  if (dev.status !== 'approved') return { error: 'Thiết bị này không được phép chấm công. Liên hệ HR.' }
  if (!await saveLook(ctx, dev.id)) return { error: 'Không đọc được thông tin máy. Hãy tải lại trang.' }
  if (!dev.look_ok && !anyPhone) {
    const twin = (await db().query(`SELECT (SELECT o.id ${TWIN_SQL}) AS id FROM clock_domain_device a WHERE a.id = $1`, [dev.id])).rows[0] as { id: string | null }
    if (twin.id) {
      await db().query("UPDATE clock_domain_device SET status = 'pending', reason = 'Máy giống máy của người khác' WHERE id = $1", [dev.id])
      await notifyReviewers(`📱 ${e.display_name}: điện thoại giống máy của người khác`, 'Chờ duyệt ở Nhân sự & thiết bị', e.uuid)
      return { error: 'Điện thoại này giống máy của người khác. Đã báo HR, HR duyệt xong bạn chấm được.' }
    }
    await db().query('UPDATE clock_domain_device SET look_ok = true WHERE id = $1', [dev.id])
  }
  return { dev }
}
async function issueDeviceCookie(ctx: Ctx, deviceRow: string) {
  const token = randomBytes(32).toString('hex')
  await db().query('UPDATE clock_domain_device SET token_hash = $2 WHERE id = $1', [deviceRow, sha(token)])
  const secure = ctx.secure ? '; Secure' : ''
  ctx.reply.header('set-cookie', `${DEVICE_COOKIE}=${token}; Max-Age=${400 * 24 * 3600}; Path=${PREFIX}; HttpOnly; SameSite=Lax${secure}`)
}

// ---------------------------------------------------------------- employee side
async function actor(ctx: Ctx) { return get_actor_employee(ctx.user) }
const consentGiven = async (emp: string) => (await db().query<{ version: string }>('SELECT version FROM clock_domain_consent WHERE employee_id = $1', [emp])).rows[0]?.version === CONSENT_VERSION

async function status(ctx: Ctx) {
  const e = await actor(ctx)
  const cfg = await office(), now = vnParts(new Date())
  const events = (await db().query<EventRow>(`SELECT ${EVENT_COLS} FROM clock_domain_event WHERE employee_id = $1 AND local_date = $2 ORDER BY server_ts, id`, [e.uuid, now.date])).rows.map(shapeEvent)
  const { device, conflict, orphan, owner } = await resolveDevice(ctx, e.uuid, ctx.query.device_id)
  const rule = await personRule(e.uuid, cfg), mode = rule.mode, ip = clientIp(ctx), net = ipAllowed(ip, cfg.ip_prefixes), rev = isReviewer(ctx, e)
  await seen(ip, e.uuid)
  // ADR-0188: whatever this browser forgot, the page offers "Đăng ký máy này" with no reason to type and nothing to wait for.
  const free = rule.anyPhone && !conflict && device?.status !== 'approved'
  const approvedRows = (await db().query<{ label: string; has_key: boolean }>("SELECT label, credential_id IS NOT NULL AS has_key FROM clock_domain_device WHERE employee_id = $1 AND status = 'approved' ORDER BY id DESC", [e.uuid])).rows
  const approved = approvedRows.length
  const hasIn = events.some(v => v.type === 'in' && v.status !== 'rejected')
  const lastOut = [...events].reverse().find(v => v.type === 'out' && v.status !== 'rejected')
  return {
    employee: { id: e.uuid, name: e.display_name || e.employee_code, code: e.employee_code, work_mode: mode, remote_half: rule.half }, today: now.date, now_local: now.time, events,
    consent: { given: await consentGiven(e.uuid), version: CONSENT_VERSION, text: CONSENT_TEXT },
    device: {
      status: conflict ? 'conflict' : free ? 'none' : (device?.status ?? (orphan ? 'lost' : 'none')), label: device?.label ?? null, method: methodOf(device?.label ?? null),
      registered_at: device?.first_seen ?? null, passkey_at: device?.passkey_at ?? null, has_passkey: !!device?.credential_id, reason: device?.reason ?? null,
      employee_has_approved: !free && approved > 0,
      // This browser is not the approved phone's one, but the person has an approved phone with a key: offer device/rekey/ "recover".
      can_recover: !conflict && ['none', 'lost', 'pending', 'replaced'].includes(device?.status ?? 'none') && approvedRows.some(d => d.has_key),
      current_label: free || device?.status === 'approved' ? null : approvedRows[0]?.label ?? null,
      // HR / CEO see whose phone it is, so they know which one to remove; staff only see "someone else"
      owner: conflict && owner && rev ? (await db().query<{ code: string; name: string }>('SELECT employee_code AS code, display_name AS name FROM people_domain_employee WHERE uuid = $1', [owner])).rows[0] ?? null : null,
    },
    wifi: { required: mode === 'office', configured: net.configured, ok: mode !== 'office' || (net.configured && net.ok), verified: mode === 'office' && net.configured && net.ok, hidden: mode === 'office' && !net.ok && hidesAddress(ip), ip: rev ? ip : null, can_setup: rev },
    next: hasIn ? 'out' : 'in', checked_in: hasIn, last_out: lastOut?.local_time ?? null, flag_text: FLAG_TEXT, quick: cfg.quick_mode || rule.wifiOnly, selfie: cfg.selfie_required,
    exception: rule.wifiOnly && !cfg.quick_mode ? { wifi_only: true, until: rule.until } : null,
    can_review: rev, can_view_team: rev || (await ledTeams(e)).length > 0,
  }
}

async function registerDevice(ctx: Ctx) {
  const e = await actor(ctx), u = ua(ctx), cfg = await office(), b = ctx.data ?? {}
  if (!MOBILE_UA.test(u)) return msg(400, 'Hãy đăng ký thiết bị bằng điện thoại cá nhân của bạn.')
  const rule = await personRule(e.uuid, cfg)
  if (rule.wifiOnly) cfg.selfie_required = false // may have no camera
  if (cfg.selfie_required && !await consentGiven(e.uuid)) return msg(403, 'Bạn cần đồng ý thông báo thu thập ảnh trước')
  const deviceId = String(b.device_id ?? '')
  if (!DEVICE_ID_RE.test(deviceId)) return msg(400, 'Thiếu mã thiết bị. Hãy tải lại trang.')
  const { device, conflict, orphan } = await resolveDevice(ctx, e.uuid, deviceId)
  if (conflict) return msg(409, 'Thiết bị này đã được đăng ký cho nhân viên khác. Hãy dùng điện thoại của chính bạn.')
  if (rule.anyPhone && device?.status !== 'approved') return registerFreely(ctx, e, deviceId)
  if (device && device.status !== 'replaced') return { status: device.status, has_passkey: !!device.credential_id }
  if (orphan) return msg(409, 'Máy này đã đăng ký nhưng trình duyệt không còn nhận ra. Nhờ HR "Đặt lại thiết bị" rồi đăng ký lại.')
  const photo = readPhoto(b.photo)
  if (!photo && cfg.selfie_required) return msg(400, 'Cần ảnh selfie chụp từ camera để đăng ký thiết bị')
  const mine = (await db().query<{ status: string }>("SELECT status FROM clock_domain_device WHERE employee_id = $1 AND status IN ('approved','pending')", [e.uuid])).rows
  if (mine.some(d => d.status === 'pending')) return msg(409, 'Bạn đã gửi yêu cầu đăng ký / đổi thiết bị, đang chờ HR duyệt.')
  const approvedCount = mine.filter(d => d.status === 'approved').length
  const reason = String(b.reason ?? '').trim().slice(0, 300)
  if (approvedCount > 0 && reason.length < 5) return msg(400, 'Bạn đã có thiết bị đang dùng. Hãy nhập lý do đổi thiết bị (ví dụ: đổi máy mới).')
  // Security review 18/12/2026: a person with a blocked phone got the next one approved at once; HR decides again.
  const st = approvedCount === 0 && !await hasBlocked(e.uuid) ? 'approved' : 'pending'
  const id = (await db().query<{ id: string }>(
    'INSERT INTO clock_domain_device (employee_id, device_id, label, status, fp_hash, reason, photo) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
    [e.uuid, deviceId, deviceLabel(u, b.model), st, fpHashOf(b.fp), approvedCount > 0 ? reason : null, photo])).rows[0].id
  await issueDeviceCookie(ctx, id)
  await saveLook(ctx, id)
  if (st === 'pending') await notifyReviewers(`📱 ${e.display_name} xin đổi thiết bị chấm công`, reason, e.uuid)
  return respond(201, { status: st, has_passkey: false })
}

/** ADR-0188: this browser becomes the person's phone at once; the earlier one stops counting, an open request is withdrawn. */
async function registerFreely(ctx: Ctx, e: Employee, deviceId: string) {
  const b = ctx.data ?? {}, label = deviceLabel(ua(ctx), b.model)
  const id = await atomic(async () => {
    await db().query("DELETE FROM clock_domain_device WHERE employee_id = $1 AND status = 'pending'", [e.uuid])
    await db().query("UPDATE clock_domain_device SET status = 'replaced' WHERE employee_id = $1 AND status = 'approved'", [e.uuid])
    await db().query("UPDATE clock_domain_device SET device_id = 'replaced-' || id, token_hash = NULL WHERE employee_id = $1 AND device_id = $2", [e.uuid, deviceId])
    return (await db().query<{ id: string }>(
      "INSERT INTO clock_domain_device (employee_id, device_id, label, status, fp_hash, look_ok) VALUES ($1,$2,$3,'approved',$4,true) RETURNING id",
      [e.uuid, deviceId, label, fpHashOf(b.fp)])).rows[0].id
  })
  await issueDeviceCookie(ctx, id)
  await saveLook(ctx, id)
  await audit({ employee: e.uuid, action: 'device_auto_approved', json: { device: label }, by: e })
  return respond(201, { status: 'approved', has_passkey: false })
}

async function passkeyOptions(ctx: Ctx) {
  const e = await actor(ctx), rpID = rpOf(ctx)
  if (!rpID) return msg(400, 'Tên miền không được phép dùng khoá bảo mật')
  const { device, conflict } = await resolveDevice(ctx, e.uuid, ctx.query.device_id)
  if (conflict || !device || !['approved', 'pending'].includes(device.status)) return msg(400, 'Hãy đăng ký thiết bị này trước')
  if (device.credential_id) return msg(409, 'Máy này đã có khoá Face ID / vân tay. Muốn tạo lại, nhờ HR "Đặt lại thiết bị".')
  const challenge = WA.newChallenge()
  await db().query('DELETE FROM clock_domain_challenge WHERE expires_at < now()')
  await db().query("INSERT INTO clock_domain_challenge (nonce, employee_id, kind, wa_challenge, device_row, expires_at) VALUES ($1,$2,'register',$3,$4, now() + interval '2 minutes')",
    [randomBytes(16).toString('hex'), e.uuid, challenge, device.id])
  return WA.registrationOptions({ challenge, rpID, userId: `mrerp-emp-${e.uuid}`, userName: `${e.employee_code}-${e.display_name}`.slice(0, 60), displayName: e.display_name || e.employee_code })
}

async function passkeyVerify(ctx: Ctx) {
  const e = await actor(ctx), rpID = rpOf(ctx), origin = originOf(ctx)
  if (!rpID || !origin) return msg(400, 'Nguồn truy cập không hợp lệ')
  const { device, conflict } = await resolveDevice(ctx, e.uuid, ctx.data?.device_id)
  if (conflict || !device) return msg(400, 'Hãy đăng ký thiết bị này trước')
  if (device.credential_id) return msg(409, 'Máy này đã có khoá Face ID / vân tay. Muốn tạo lại, nhờ HR "Đặt lại thiết bị".')
  const ch = (await db().query<{ nonce: string; wa_challenge: string }>(
    "SELECT nonce, wa_challenge FROM clock_domain_challenge WHERE employee_id = $1 AND device_row = $2 AND kind = 'register' AND NOT used AND expires_at > now() ORDER BY expires_at DESC LIMIT 1",
    [e.uuid, device.id])).rows[0]
  if (!ch) return msg(400, 'Phiên tạo khoá đã hết hạn. Hãy thử lại.')
  let v
  try { v = WA.verifyRegistration(ctx.data?.response, { challenge: ch.wa_challenge, origin, rpID }) } catch (err) { return msg(400, 'Khoá bảo mật không hợp lệ: ' + String((err as Error).message).slice(0, 120)) }
  if ((await db().query('SELECT 1 FROM clock_domain_device WHERE credential_id = $1 AND id <> $2', [v.credentialId, device.id])).rows.length) return msg(409, 'Khoá bảo mật này đã gắn với thiết bị khác')
  if (!await useChallenge(ch.nonce)) return msg(400, 'Phiên tạo khoá đã hết hạn. Hãy thử lại.')
  const set = await db().query('UPDATE clock_domain_device SET credential_id = $2, public_key = $3, alg = $4, counter = $5, transports = $6, passkey_at = now(), label = $7 WHERE id = $1 AND credential_id IS NULL',
    [device.id, v.credentialId, v.publicKey, v.alg, v.counter, JSON.stringify(v.transports), deviceLabel(ua(ctx), ctx.data?.model)])
  if (!set.rowCount) return msg(409, 'Máy này đã có khoá Face ID / vân tay. Muốn tạo lại, nhờ HR "Đặt lại thiết bị".')
  await audit({ employee: e.uuid, action: 'passkey_created', json: { device: device.label }, by: e })
  return { ok: true }
}

async function consent(ctx: Ctx) {
  const e = await actor(ctx)
  await db().query(`INSERT INTO clock_domain_consent (employee_id, version, accepted_at, ip, user_agent) VALUES ($1,$2,now(),$3,$4)
    ON CONFLICT (employee_id) DO UPDATE SET version = EXCLUDED.version, accepted_at = EXCLUDED.accepted_at, ip = EXCLUDED.ip, user_agent = EXCLUDED.user_agent`,
  [e.uuid, CONSENT_VERSION, clientIp(ctx).slice(0, 64), ua(ctx)])
  return { ok: true }
}

async function challenge(ctx: Ctx) {
  const e = await actor(ctx), rpID = rpOf(ctx), kind = ctx.query.for === 'rekey' ? 'rekey' : 'punch'
  if (!rpID) return msg(400, 'Tên miền không được phép')
  const creds = (await db().query<{ credential_id: string; transports: string[] }>(
    "SELECT credential_id, transports FROM clock_domain_device WHERE employee_id = $1 AND status = 'approved' AND credential_id IS NOT NULL", [e.uuid])).rows
  if (!creds.length) return respond(400, { message: 'Thiết bị chưa có khoá bảo mật Face ID / vân tay. Hãy hoàn tất bước tạo khoá.', detail: 'Thiết bị chưa có khoá bảo mật Face ID / vân tay.', code: 'need_passkey' })
  const wa = WA.newChallenge(), nonce = randomBytes(16).toString('hex')
  await db().query('DELETE FROM clock_domain_challenge WHERE expires_at < now()')
  await db().query("INSERT INTO clock_domain_challenge (nonce, employee_id, kind, wa_challenge, expires_at) VALUES ($1,$2,$3,$4, now() + interval '2 minutes')", [nonce, e.uuid, kind, wa])
  return { nonce, expires_in: 120, webauthn: WA.authenticationOptions({ challenge: wa, rpID, credentials: creds.map(c => ({ id: c.credential_id, transports: c.transports ?? [] })) }) }
}

/** "Đổi" on a registered phone (user, 16/12/2026), proven by that phone's own key (Face ID / fingerprint / screen code):
 *  - rekey: drop the key; the device stays approved and makes a new key at once (same phone, whatever unlock it has now);
 *  - recover: the browser lost its device cookie (site data cleared, home-screen icon) → the key gets the cookie back, no HR
 *    needed. A change request this same browser already sent is withdrawn (user, 22/12/2026). A phone HR blocked stays blocked.
 *  Another phone still goes through register + HR approval. No key at all → device/help/ asks HR to reset. */
async function deviceRekey(ctx: Ctx) {
  const e = await actor(ctx), u = ua(ctx), b = ctx.data ?? {}
  if (!MOBILE_UA.test(u)) return msg(400, 'Chỉ làm được trên điện thoại.')
  if (!['rekey', 'recover'].includes(b.action)) return msg(400, 'Thao tác không hợp lệ')
  const rpID = rpOf(ctx), origin = originOf(ctx)
  if (!rpID || !origin) return msg(400, 'Nguồn truy cập không hợp lệ')
  const ch = (await db().query<{ nonce: string; employee_id: string; wa_challenge: string; used: boolean; live: boolean }>(
    "SELECT nonce, employee_id, wa_challenge, used, expires_at > now() AS live FROM clock_domain_challenge WHERE nonce = $1 AND kind = 'rekey'", [String(b.nonce ?? '')])).rows[0]
  if (!ch || ch.employee_id !== e.uuid || ch.used || !ch.live) return msg(400, 'Phiên xác minh đã hết hạn. Hãy thử lại.')
  const a = b.assertion
  const dev = a && typeof a.id === 'string'
    ? (await db().query<DeviceRow>(`SELECT ${DEVICE_COLS} FROM clock_domain_device WHERE employee_id = $1 AND credential_id = $2`, [e.uuid, a.id])).rows[0] ?? null : null
  if (!dev) return msg(403, 'Không xác minh được bằng khoá của máy đã đăng ký.')
  if (dev.status !== 'approved') return msg(403, 'Thiết bị này không còn được dùng để chấm công.')
  const tok = await deviceByToken(ctx)
  if (tok && tok.employee_id !== e.uuid) return msg(403, 'Trình duyệt này đang gắn với thiết bị của nhân viên khác.')
  if (tok?.status === 'blocked') return msg(403, 'Máy này bị HR từ chối. Liên hệ HR.')
  try { WA.verifyAuthentication(a, { challenge: ch.wa_challenge, origin, rpID, publicKey: dev.public_key!, alg: dev.alg!, counter: Number(dev.counter) }) }
  catch { return msg(403, 'Xác minh Face ID / vân tay không thành công.') }
  if (!await useChallenge(ch.nonce)) return msg(400, 'Phiên xác minh đã hết hạn. Hãy thử lại.')
  if (b.action === 'rekey') {
    await db().query("UPDATE clock_domain_device SET credential_id = NULL, public_key = NULL, alg = NULL, counter = 0, transports = '[]', passkey_at = NULL WHERE id = $1", [dev.id])
    await audit({ employee: e.uuid, action: 'passkey_reset_self', json: { device: dev.label }, by: e })
  } else {
    const cid = DEVICE_ID_RE.test(String(b.device_id ?? '')) ? String(b.device_id) : null
    const holders = cid ? (await db().query<{ id: string; employee_id: string; status: string }>('SELECT id, employee_id, status FROM clock_domain_device WHERE device_id = $1 AND id <> $2', [cid, dev.id])).rows : []
    if (holders.some(h => h.employee_id !== e.uuid || !['pending', 'replaced'].includes(h.status))) return msg(409, 'Mã trình duyệt đang gắn với thiết bị khác.')
    const mine = [...holders.map(h => h.id), ...(tok && tok.id !== dev.id ? [tok.id] : [])]
    await atomic(async () => {
      // This browser's own open request goes away; a replaced row stays for the history but gives up the browser id.
      await db().query("DELETE FROM clock_domain_device WHERE id = ANY($1::bigint[]) AND employee_id = $2 AND status = 'pending'", [mine, e.uuid])
      await db().query("UPDATE clock_domain_device SET device_id = 'replaced-' || id, token_hash = NULL WHERE id = ANY($1::bigint[]) AND employee_id = $2 AND status = 'replaced'", [mine, e.uuid])
      if (cid) await db().query('UPDATE clock_domain_device SET device_id = $2 WHERE id = $1', [dev.id, cid])
    })
    await audit({ employee: e.uuid, action: 'device_recovered', json: { device: dev.label }, by: e })
  }
  await issueDeviceCookie(ctx, dev.id)
  return { ok: true, action: b.action }
}

/** The phone has no working key (phone reset, key deleted): ask HR to reset the device. */
async function deviceHelp(ctx: Ctx) {
  const e = await actor(ctx), reason = String(ctx.data?.reason ?? '').trim().slice(0, 200)
  await audit({ employee: e.uuid, action: 'device_help', reason, by: e })
  await notifyReviewers(`📱 ${e.display_name || e.employee_code} cần đặt lại thiết bị chấm công`, reason || 'Không xác minh được khoá trên điện thoại', e.uuid)
  return { ok: true }
}

async function dayFlags(emp: string, type: string, mode: string) {
  const today = vnParts(new Date()).date
  const evs = (await db().query<{ type: string }>("SELECT type FROM clock_domain_event WHERE employee_id = $1 AND local_date = $2 AND status <> 'rejected'", [emp, today])).rows
  const flags: string[] = []
  if (mode === 'remote') flags.push('remote')
  if (type === 'in' && evs.some(v => v.type === 'in')) flags.push('duplicate_in')
  if (type === 'out' && !evs.some(v => v.type === 'in')) flags.push('out_without_in')
  return flags
}
async function tooSoon(emp: string, type: string) {
  const r = (await db().query<{ server_ts: string }>('SELECT server_ts FROM clock_domain_event WHERE employee_id = $1 AND type = $2 ORDER BY id DESC LIMIT 1', [emp, type])).rows[0]
  return !!r && Date.now() - new Date(r.server_ts).getTime() < 60000
}

async function punch(ctx: Ctx) {
  const e = await actor(ctx), u = ua(ctx), b = ctx.data ?? {}, cfg = await office()
  if (!MOBILE_UA.test(u)) return msg(400, 'Chỉ chấm công bằng điện thoại cá nhân. Hãy mở mrecom.vn trên điện thoại của bạn.')
  if (!['in', 'out'].includes(b.type)) return msg(400, 'Loại chấm công không hợp lệ')
  const rule = await personRule(e.uuid, cfg)
  const quick = cfg.quick_mode || rule.wifiOnly, needSelfie = !quick && cfg.selfie_required
  if (needSelfie && !await consentGiven(e.uuid)) return msg(403, 'Bạn cần đồng ý thông báo thu thập ảnh trước khi chấm công')
  // (1) office wifi for "Văn phòng" people, for both in and out
  const mode = rule.mode, ip = clientIp(ctx), net = ipAllowed(ip, cfg.ip_prefixes)
  await seen(ip, e.uuid)
  if (mode === 'office' && !net.configured) return msg(403, 'Chưa thiết lập wifi văn phòng nên chưa chấm công được. Hãy báo HR thiết lập.')
  if (mode === 'office' && !net.ok) return msg(403, 'Chưa bắt wifi công ty. Hãy kết nối wifi công ty (không dùng 4G/5G) rồi thử lại.')
  if (await tooSoon(e.uuid, b.type)) return msg(429, 'Bạn vừa chấm công xong. Vui lòng đợi một phút.')

  let dev: DeviceRow | null = null, photo: Buffer | null = null, fpNow: string | null = null
  const flags = await dayFlags(e.uuid, b.type, mode)
  if (rule.wifiOnly && !cfg.quick_mode) {
    const w = await wifiDevice(ctx, e, rule.anyPhone)
    if ('error' in w) return msg(403, w.error)
    dev = w.dev
    flags.push('wifi_only')
    await db().query('UPDATE clock_domain_device SET last_seen = now() WHERE id = $1', [dev.id])
  }
  if (!quick) {
    // (2) the registered, approved phone proves itself with its passkey (Face ID / fingerprint)
    const rpID = rpOf(ctx), origin = originOf(ctx)
    if (!rpID || !origin) return msg(400, 'Nguồn truy cập không hợp lệ')
    const ch = (await db().query<{ nonce: string; employee_id: string; wa_challenge: string; used: boolean; live: boolean }>(
      "SELECT nonce, employee_id, wa_challenge, used, expires_at > now() AS live FROM clock_domain_challenge WHERE nonce = $1 AND kind = 'punch'", [String(b.nonce ?? '')])).rows[0]
    if (!ch || ch.employee_id !== e.uuid || ch.used || !ch.live) return msg(400, 'Phiên chấm công đã hết hạn. Hãy bấm chấm công lại.')
    const a = b.assertion
    dev = a && typeof a.id === 'string'
      ? (await db().query<DeviceRow>(`SELECT ${DEVICE_COLS} FROM clock_domain_device WHERE employee_id = $1 AND credential_id = $2`, [e.uuid, a.id])).rows[0] ?? null : null
    if (!dev) return msg(403, 'Chưa xác thực được thiết bị đã đăng ký (Face ID / vân tay). Hãy thử lại trên điện thoại đã đăng ký.')
    if (dev.status === 'pending') return msg(403, 'Thiết bị đang chờ HR duyệt. Bạn chấm công được sau khi được duyệt.')
    if (dev.status !== 'approved') return msg(403, 'Thiết bị này không được phép chấm công. Liên hệ HR.')
    try {
      const v = WA.verifyAuthentication(a, { challenge: ch.wa_challenge, origin, rpID, publicKey: dev.public_key!, alg: dev.alg!, counter: Number(dev.counter) })
      await db().query('UPDATE clock_domain_device SET counter = $2 WHERE id = $1', [dev.id, v.newCounter])
    } catch (err) { return msg(403, 'Xác thực Face ID / vân tay không thành công: ' + String((err as Error).message).slice(0, 100)) }
    if (!await useChallenge(ch.nonce)) return msg(400, 'Phiên chấm công đã hết hạn. Hãy bấm chấm công lại.')
    const tokRow = await deviceByToken(ctx)
    if (tokRow && tokRow.employee_id !== e.uuid) return msg(403, 'Trình duyệt này đang dùng thiết bị của nhân viên khác. Hãy dùng điện thoại của chính bạn.')
    if (tokRow && tokRow.id !== dev.id) flags.push('cookie_mismatch')
    fpNow = fpHashOf(b.fp)
    if (dev.fp_hash && fpNow && dev.fp_hash !== fpNow) flags.push('fp_changed')
    if (!dev.fp_hash && fpNow) await db().query('UPDATE clock_domain_device SET fp_hash = $2 WHERE id = $1', [dev.id, fpNow])
    await saveLook(ctx, dev.id)
    // (3) selfie taken live from the camera
    photo = readPhoto(b.photo)
    if (!photo && needSelfie) return msg(400, 'Cần ảnh selfie chụp từ camera')
    if (photo && Number.isFinite(Number(b.captured_at)) && Math.abs(Date.now() - Number(b.captured_at)) > 90000) flags.push('photo_stale')
    await db().query('UPDATE clock_domain_device SET last_seen = now(), label = $2 WHERE id = $1', [dev.id, deviceLabel(u, b.model)])
    if (!getCookie(ctx, DEVICE_COOKIE) || !dev.token_hash) await issueDeviceCookie(ctx, dev.id)
  }
  const real = flags.filter(f => !INFO_FLAGS.has(f))
  const st = real.length ? 'review' : 'ok'
  const { id, date } = await addEvent({ emp: e.uuid, type: b.type, mode, device: dev, label: deviceLabel(u, b.model), ip, ua: u, webauthn: !quick, fp: fpNow, photo, flags, status: st })
  await recomputeDay(e.uuid, date, (ctx.user as any).id ?? null)
  if (real.length) await notifyReviewers(`🕒 Chấm công cần duyệt: ${e.display_name}`, real.map(f => FLAG_TEXT[f] ?? f).join(', '), e.uuid)
  const row = (await db().query<EventRow>(`SELECT ${EVENT_COLS} FROM clock_domain_event WHERE id = $1`, [id])).rows[0]
  return respond(201, { event: shapeEvent(row), flag_text: FLAG_TEXT })
}

// ---------------------------------------------------------------- HR / CEO
/** Which network each person opened Chấm công from (kept 30 days), so HR can see the company's networks. */
async function seen(ip: string, emp: string) {
  if (!ip) return
  await db().query(`INSERT INTO clock_domain_netseen (entry, employee_id) VALUES ($1, $2)
    ON CONFLICT (entry, employee_id) DO UPDATE SET last_seen = now(), hits = clock_domain_netseen.hits + 1`, [ipEntryFor(ip), emp])
}
/** clock_domain_office.ip_prefixes follows the network list (older builds read it). */
async function syncOffice(by: string) {
  await db().query(`UPDATE clock_domain_office SET ip_prefixes = COALESCE((SELECT string_agg(entry, ',' ORDER BY id) FROM clock_domain_network), ''),
    updated_by_id = $1, updated_at = now() WHERE id = 1`, [by])
}
// User 26/12/2026: a hidden wifi still lets people clock in (syncOffice folds every row into ip_prefixes), but only the
// Administrator sees it in "Mạng văn phòng"; it leaves no Nhật ký line, like the Administrator's silent sheet edits.
async function addNetwork(me: Employee, entry: string, label: string, hidden = false) {
  const r = await db().query<{ id: number }>(`INSERT INTO clock_domain_network (entry, label, added_by_id, hidden) VALUES ($1, $2, $3, $4)
    ON CONFLICT (entry) DO NOTHING RETURNING id`, [entry, label, me.uuid, hidden])
  if (!r.rows.length) return false
  await syncOffice(me.uuid)
  if (!hidden) await audit({ action: 'office_network_add', json: { added: entry, label }, by: me })
  return true
}
async function wifiAddCurrent(ctx: Ctx) {
  const me = await reviewer(ctx), ip = clientIp(ctx), entry = ipEntryFor(ip)
  await addNetwork(me, entry, String(ctx.data?.label ?? '').trim().slice(0, 60))
  return { ok: true, entry, ip }
}
async function networksList(ctx: Ctx) {
  await reviewer(ctx)
  await db().query("DELETE FROM clock_domain_netseen WHERE last_seen < now() - interval '30 days'")
  const ip = clientIp(ctx), cfg = await office(), canHide = !!(ctx.user as any).is_superuser
  const networks = (await db().query(`
    SELECT n.id, n.entry, n.label, n.added_at, n.hidden, COALESCE(e.display_name, '') AS added_by
      FROM clock_domain_network n LEFT JOIN people_domain_employee e ON e.uuid = n.added_by_id
     WHERE $1::boolean OR NOT n.hidden ORDER BY n.id`, [canHide])).rows
  const days = Math.min(30, Math.max(1, Number(ctx.query.days) || 7))
  const rows = (await db().query<{ entry: string; people: string; hits: string; last_seen: string; names: string[] }>(`
    SELECT s.entry, COUNT(*) AS people, SUM(s.hits) AS hits, MAX(s.last_seen) AS last_seen,
           (array_agg(COALESCE(NULLIF(e.display_name, ''), e.employee_code) ORDER BY s.last_seen DESC))[1:20] AS names
      FROM clock_domain_netseen s JOIN people_domain_employee e ON e.uuid = s.employee_id
     WHERE s.last_seen > now() - make_interval(days => $1) AND ${not_admin_sql('e')}
     GROUP BY s.entry ORDER BY COUNT(*) DESC, MAX(s.last_seen) DESC LIMIT 50`, [days])).rows
  // a hidden wifi must not surface anywhere HR looks, not even as observed traffic: drop its entry from "seen" for non-admins
  const hiddenEntries = canHide ? new Set<string>() : new Set((await db().query<{ entry: string }>('SELECT entry FROM clock_domain_network WHERE hidden')).rows.map(r => r.entry))
  const seenList = rows.filter(r => !hiddenEntries.has(r.entry)).map(r => ({ entry: r.entry, people: Number(r.people), hits: Number(r.hits), last_seen: r.last_seen, names: r.names, allowed: ipAllowed(r.entry.endsWith(':') ? r.entry + '0' : r.entry, cfg.ip_prefixes).ok }))
  const by = new Map(seenList.map(r => [r.entry, r]))
  return {
    your_ip: ip, your_entry: ipEntryFor(ip), your_ok: ipAllowed(ip, cfg.ip_prefixes).ok, days, can_hide: canHide,
    networks: networks.map((n: any) => ({ ...n, people: by.get(n.entry)?.people ?? 0, last_seen: by.get(n.entry)?.last_seen ?? null, names: by.get(n.entry)?.names ?? [] })),
    seen: seenList,
  }
}
async function networkAdd(ctx: Ctx) {
  const me = await reviewer(ctx), b = ctx.data ?? {}
  const entry = b.current === true ? ipEntryFor(clientIp(ctx)) : validEntry(String(b.entry ?? ''))
  if (!entry) return msg(400, 'IP không hợp lệ. Ví dụ: 123.16.156.54')
  const hidden = b.hidden === true && !!(ctx.user as any).is_superuser // only the Administrator may add a hidden wifi
  if (!await addNetwork(me, entry, String(b.label ?? '').trim().slice(0, 60), hidden)) return msg(409, 'IP này đã có trong danh sách')
  return respond(201, { ok: true, entry, hidden })
}
async function networkEdit(ctx: Ctx) {
  const me = await reviewer(ctx), label = String(ctx.data?.label ?? '').trim().slice(0, 60), canHide = !!(ctx.user as any).is_superuser
  // only the Administrator may touch a hidden row; to everyone else it is as if it does not exist
  const r = await db().query<{ entry: string; hidden: boolean }>('UPDATE clock_domain_network SET label = $2 WHERE id = $1 AND ($3::boolean OR NOT hidden) RETURNING entry, hidden', [Number(ctx.params.id), label, canHide])
  if (!r.rows.length) throw notFound()
  if (!r.rows[0].hidden) await audit({ action: 'office_network_label', json: { entry: r.rows[0].entry, label }, by: me })
  return { ok: true }
}
async function networkDelete(ctx: Ctx) {
  const me = await reviewer(ctx), canHide = !!(ctx.user as any).is_superuser
  const r = await db().query<{ entry: string; label: string; hidden: boolean }>('DELETE FROM clock_domain_network WHERE id = $1 AND ($2::boolean OR NOT hidden) RETURNING entry, label, hidden', [Number(ctx.params.id), canHide])
  if (!r.rows.length) throw notFound()
  await syncOffice(me.uuid)
  if (!r.rows[0].hidden) await audit({ action: 'office_network_remove', json: { removed: r.rows[0].entry, label: r.rows[0].label }, by: me })
  return { ok: true }
}
async function configGet(ctx: Ctx) {
  await reviewer(ctx)
  const c = await office()
  return { ip_prefixes: c.ip_prefixes, your_ip: clientIp(ctx), updated_at: c.updated_at, quick_mode: c.quick_mode, selfie_required: c.selfie_required, required_from_code: c.required_from_code, work_start: c.work_start, work_end: c.work_end, late_grace: Number(c.late_grace ?? 3), pm_start: c.pm_start ?? '13:30', am_end: c.am_end ?? '12:00' }
}
const HM_RE = /^([01]\d|2[0-3]):[0-5]\d$/
async function configPut(ctx: Ctx) {
  const me = await reviewer(ctx), b = ctx.data ?? {}, c = await office()
  let ips = c.ip_prefixes
  if (typeof b.ip_prefixes === 'string') {
    const list = [...new Set(b.ip_prefixes.split(',').map((x: string) => validEntry(x)).filter((x: string | null): x is string => !!x))] as string[]
    await db().query('DELETE FROM clock_domain_network WHERE NOT (entry = ANY($1::text[]))', [list])
    for (const en of list) await db().query('INSERT INTO clock_domain_network (entry, added_by_id) VALUES ($1, $2) ON CONFLICT (entry) DO NOTHING', [en, me.uuid])
    ips = (await db().query<{ s: string }>("SELECT COALESCE(string_agg(entry, ',' ORDER BY id), '') s FROM clock_domain_network")).rows[0].s
  }
  const next = {
    ip_prefixes: ips,
    quick_mode: typeof b.quick_mode === 'boolean' ? b.quick_mode : c.quick_mode,
    selfie_required: typeof b.selfie_required === 'boolean' ? b.selfie_required : c.selfie_required,
    required_from_code: typeof b.required_from_code === 'string' ? b.required_from_code.trim().slice(0, 64) : c.required_from_code,
    work_start: typeof b.work_start === 'string' && HM_RE.test(b.work_start) ? b.work_start : c.work_start,
    work_end: typeof b.work_end === 'string' && HM_RE.test(b.work_end) ? b.work_end : c.work_end,
    late_grace: Number.isInteger(b.late_grace) && b.late_grace >= 0 && b.late_grace <= 60 ? b.late_grace : Number(c.late_grace ?? 3),
    pm_start: typeof b.pm_start === 'string' && HM_RE.test(b.pm_start) ? b.pm_start : c.pm_start ?? '13:30',
    am_end: typeof b.am_end === 'string' && HM_RE.test(b.am_end) ? b.am_end : c.am_end ?? '12:00',
  }
  if (toMin(next.work_end) <= toMin(next.work_start)) throw bad('Hết ca phải sau vào ca')
  if (!(toMin(next.work_start) < toMin(next.am_end) && toMin(next.am_end) <= toMin(next.pm_start) && toMin(next.pm_start) < toMin(next.work_end)))
    throw bad(`Vào ca chiều phải từ ${next.am_end} và trước hết ca`)
  if (next.required_from_code && !/^[A-Za-z]*\d+$/.test(next.required_from_code)) throw bad('Mã bắt đầu không hợp lệ (ví dụ MRE003)')
  await db().query(`UPDATE clock_domain_office SET ip_prefixes = $1, quick_mode = $2, selfie_required = $3, required_from_code = $4, work_start = $5, work_end = $6, late_grace = $8,
    pm_start = $9, am_end = $10, updated_by_id = $7, updated_at = now() WHERE id = 1`, [next.ip_prefixes, next.quick_mode, next.selfie_required, next.required_from_code, next.work_start, next.work_end, me.uuid, next.late_grace, next.pm_start, next.am_end])
  const changed = Object.fromEntries(Object.entries(next).filter(([k, v]) => String((c as any)[k]) !== String(v)))
  if (Object.keys(changed).length) await audit({ action: 'config', json: changed, by: me })
  return { ok: true }
}

async function devicesList(ctx: Ctx) {
  await reviewer(ctx)
  const where: string[] = [], p: unknown[] = []
  if (ctx.query.status) { p.push(ctx.query.status); where.push(`a.status = $${p.length}`) }
  if (/^[0-9a-f-]{36}$/.test(ctx.query.employee_id ?? '')) { p.push(ctx.query.employee_id); where.push(`a.employee_id = $${p.length}`) }
  // last punch from the device: where it was used and how often (user 17/12/2026: tell whose phone it is before removing it)
  const rows = (await db().query<any>(
    `SELECT a.id, a.employee_id, a.label, a.status, a.first_seen, a.last_seen, a.passkey_at, a.reason, a.photo IS NOT NULL AS has_photo, a.credential_id IS NOT NULL AS has_passkey,
       e.display_name AS full_name, e.employee_code,
       (SELECT o.label FROM clock_domain_device o WHERE o.employee_id = a.employee_id AND o.status = 'approved' AND o.id <> a.id LIMIT 1) AS current_label,
       (SELECT oe.employee_code || ' · ' || oe.display_name ${TWIN_SQL}) AS twin,
       (SELECT v.ip FROM clock_domain_event v WHERE v.device_row = a.id ORDER BY v.id DESC LIMIT 1) AS last_ip,
       (SELECT count(*)::int FROM clock_domain_event v WHERE v.device_row = a.id) AS punches
     FROM clock_domain_device a JOIN people_domain_employee e ON e.uuid = a.employee_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY a.status = 'pending' DESC, a.first_seen DESC LIMIT 300`, p)).rows
  return rows.map(r => ({ ...r, id: Number(r.id), avatar: null }))
}
async function devicePhoto(ctx: Ctx) {
  await reviewer(ctx)
  const d = (await db().query<{ photo: Buffer | null }>('SELECT photo FROM clock_domain_device WHERE id = $1', [ctx.params.id])).rows[0]
  if (!d?.photo) return msg(404, 'Không có ảnh')
  return rawResponse(200, Buffer.from(d.photo), 'image/jpeg', { 'cache-control': 'private, max-age=300' })
}
async function deviceDecide(ctx: Ctx) {
  const me = await reviewer(ctx), st = ctx.data?.status
  if (!['approved', 'blocked'].includes(st)) return msg(400, 'Trạng thái không hợp lệ')
  const d = (await db().query<DeviceRow>(`SELECT ${DEVICE_COLS} FROM clock_domain_device WHERE id = $1`, [ctx.params.id])).rows[0]
  if (!d) return msg(404, 'Không tìm thấy thiết bị')
  if (d.employee_id === me.uuid && me.rank !== 'ceo') return msg(403, 'Không tự duyệt thiết bị của mình. Hãy nhờ CEO.')
  await atomic(async () => {
    await db().query('UPDATE clock_domain_device SET status = $2, look_ok = $3 WHERE id = $1', [d.id, st, st === 'approved'])
    if (st === 'approved') await db().query("UPDATE clock_domain_device SET status = 'replaced' WHERE employee_id = $1 AND status = 'approved' AND id <> $2", [d.employee_id, d.id])
  })
  await audit({ employee: d.employee_id, action: 'device_' + st, json: { device: d.label }, reason: d.reason ?? '', by: me })
  try {
    await notify_many({ recipients: [{ uuid: d.employee_id } as any], kind: 'attendance', title: st === 'approved' ? '📱 Thiết bị chấm công đã được duyệt' : '📱 Thiết bị chấm công bị từ chối', body: d.label, target_type: 'attendance_clock' })
  } catch { /* best effort */ }
  return { ok: true }
}

/** "Team hôm nay" (user, 24/12/2026): everybody sees who of their own Teams (second Team included, ADR-0168) works or is off
 *  today. Nothing else leaves the server: no reason, no late / early request, no clock time. */
async function teamToday(ctx: Ctx) {
  const me = await get_actor_employee(ctx.user), { date } = vnParts(new Date()), cfg = await office()
  const teams = (await db().query<{ id: string; name: string }>(
    `SELECT uuid AS id, name FROM people_domain_team WHERE uuid IN (SELECT team_id FROM people_domain_employee WHERE uuid = $1
       UNION SELECT team_id FROM people_domain_extrateam WHERE employee_id = $1 UNION SELECT team_id FROM people_domain_teamleadership WHERE leader_id = $1) ORDER BY name`, [me.uuid])).rows
  if (!teams.length) return { date, teams, people: [] }
  const emps = (await db().query<{ uuid: string; name: string; code: string; status: string; work_mode: string | null; team_ids: string[] }>(
    `SELECT e.uuid, COALESCE(NULLIF(e.display_name, ''), e.employee_code) AS name, e.employee_code AS code, e.employment_status AS status, w.work_mode,
       ARRAY(SELECT x::text FROM unnest(ARRAY[e.team_id] || ARRAY(SELECT team_id FROM people_domain_extrateam WHERE employee_id = e.uuid)) x WHERE x = ANY($1::uuid[])) AS team_ids
     FROM people_domain_employee e LEFT JOIN clock_domain_workmode w ON w.employee_id = e.uuid
     WHERE ${ACTIVE()} AND (e.team_id = ANY($1::uuid[]) OR EXISTS (SELECT 1 FROM people_domain_extrateam x WHERE x.employee_id = e.uuid AND x.team_id = ANY($1::uuid[])))`, [teams.map(x => x.id)])).rows
    .filter(e => codeRequired(e.code, cfg.required_from_code)).sort((x, y) => cmpCode(x.code, y.code))
  const ids = emps.map(e => e.uuid)
  const came = new Set((await db().query<{ id: string }>(
    `SELECT employee_id AS id FROM clock_domain_event WHERE local_date = $1 AND employee_id = ANY($2::uuid[]) AND type = 'in' AND status <> 'rejected'
     UNION SELECT employee_id FROM leave_domain_attendancerecord WHERE date = $1 AND employee_id = ANY($2::uuid[]) AND jsonb_path_exists(data::jsonb, '$.punches[*] ? (@ != null && @ != "")')`, [date, ids])).rows.map(r => r.id))
  const leaves = new Map<string, Set<'am' | 'pm'>>()
  for (const l of (await db().query<{ id: string; pm_only: boolean; am_only: boolean }>(
    `SELECT requester_id AS id, start_date = $1 AND start_period = 'pm' AS pm_only, end_date = $1 AND end_period = 'am' AS am_only FROM leave_domain_leaverequest
     WHERE status = 'approved' AND kind = 'leave' AND start_date <= $1 AND end_date >= $1 AND requester_id = ANY($2::uuid[])`, [date, ids])).rows) {
    const parts = leaves.get(l.id) ?? new Set(); leaves.set(l.id, parts)
    if (!l.pm_only) parts.add('am')
    if (!l.am_only) parts.add('pm')
  }
  const remote = await remoteDays(ids, date, date), wd = new Date(`${date}T00:00:00Z`).getUTCDay(), cdays = await loadCompanyDays(date, date)
  const closed = wd === 0 || (await db().query('SELECT 1 FROM leave_domain_publicholiday WHERE is_active AND date = $1', [date])).rows.length > 0
  return {
    date, teams,
    people: emps.map(e => {
      const parts = leaves.get(e.uuid), here = came.has(e.uuid)
      // off: the whole day, one half, or 'day' = nobody is expected (Sunday, holiday, company day)
      const off = parts?.size ? (parts.size === 2 ? 'all' : [...parts][0]) : !here && (closed || companyEffect(cdays, date, wd, e.status, e.uuid)) ? 'day' : null
      return { id: e.uuid, name: e.name, code: e.code, team_ids: e.team_ids, me: e.uuid === me.uuid, state: off ? 'off' : here ? 'in' : 'wait', off, remote: off ? false : e.work_mode === 'remote' || remote.has(`${e.uuid}|${date}`) }
    }),
  }
}
/** "Hôm nay": one row per required employee (HR/CEO: everyone; Leader: own Teams, read-only). */
async function today(ctx: Ctx) {
  const me = await get_actor_employee(ctx.user)
  const rev = isReviewer(ctx, me)
  const teams = rev ? null : await ledTeams(me)
  if (!rev && !teams!.length) throw permissionDenied('Chỉ HR, CEO và Leader xem được mục này.')
  const now = vnParts(new Date()), cfg = await office()
  const date = DATE_RE.test(String(ctx.query.date ?? '')) ? String(ctx.query.date) : now.date
  const emps = (await db().query<{ uuid: string; display_name: string; employee_code: string; team_id: string | null; team_name: string | null; work_mode: string | null }>(
    `SELECT e.uuid, e.display_name, e.employee_code, e.team_id, t.name AS team_name, w.work_mode
     FROM people_domain_employee e LEFT JOIN people_domain_team t ON t.uuid = e.team_id LEFT JOIN clock_domain_workmode w ON w.employee_id = e.uuid
     WHERE ${ACTIVE()} ${teams ? 'AND e.team_id = ANY($1::uuid[])' : ''} ORDER BY e.employee_code`, teams ? [teams] : [])).rows
    .filter(e => codeRequired(e.employee_code, cfg.required_from_code))
    .sort((x, y) => cmpCode(x.employee_code, y.employee_code)) // user 17/12: Hôm nay by ERP code like the other two tabs
  const ids = emps.map(e => e.uuid)
  const devs = (await db().query<any>(
    `SELECT id, employee_id, label, status, first_seen, last_seen, reason, credential_id IS NOT NULL AS has_passkey FROM clock_domain_device
     WHERE status IN ('approved','pending') AND employee_id = ANY($1::uuid[]) ORDER BY first_seen DESC`, [ids])).rows
  const remote = await remoteDays(ids, date, date) // ADR-0164: a remote day confirmed for that date
  const evs = (await db().query<EventRow>(`SELECT ${EVENT_COLS} FROM clock_domain_event WHERE local_date = $1 AND employee_id = ANY($2::uuid[]) ORDER BY server_ts, id`, [date, ids])).rows
  const lvs = (await db().query<{ requester_id: string; start_date: string; end_date: string; start_period: string; end_period: string }>(
    `SELECT requester_id, to_char(start_date, 'YYYY-MM-DD') start_date, to_char(end_date, 'YYYY-MM-DD') end_date, start_period, end_period FROM leave_domain_leaverequest
     WHERE status = 'approved' AND kind = 'leave' AND start_date <= $1 AND end_date >= $1 AND requester_id = ANY($2::uuid[])`, [date, ids])).rows
  const recs = (await db().query<{ employee_id: string; data: any; sha256: string }>(
    `SELECT r.employee_id, r.data, b.sha256 FROM leave_domain_attendancerecord r JOIN leave_domain_attendanceimport b ON b.uuid = r.batch_id
     WHERE r.date = $1 AND r.employee_id = ANY($2::uuid[])`, [date, ids])).rows
  const by = <T extends Record<string, any>>(rows: T[], k: string) => rows.reduce((m, r) => { (m[r[k]] ||= []).push(r); return m }, {} as Record<string, T[]>)
  const devOut = (d: any) => (d ? { ...d, id: Number(d.id) } : null)
  const T = await sheetTimes(ids, date, date)
  const D = by(devs, 'employee_id'), E = by(evs, 'employee_id'), L = by(lvs, 'requester_id'), R = by(recs, 'employee_id')
  const people = emps.map(e => {
    const ds = D[e.uuid] ?? [], lv = (L[e.uuid] ?? [])[0], rec = (R[e.uuid] ?? [])[0]
    const half = lv && ((lv.start_date === date && lv.start_period === 'pm') || (lv.end_date === date && lv.end_period === 'am'))
    const set = T.get(`${e.uuid}|${date}`), punches: (string | null)[] = set ? [set.time_in, set.time_out] : rec?.data?.punches ?? []
    return {
      id: e.uuid, full_name: e.display_name || e.employee_code, employee_code: e.employee_code, work_mode: e.work_mode === 'remote' || remote.has(`${e.uuid}|${date}`) ? 'remote' : 'office', remote_half: e.work_mode === 'remote' ? null : remoteHalf(remote.get(`${e.uuid}|${date}`)), department_name: e.team_name,
      device: devOut(ds.find(d => d.status === 'approved')),
      pending_device: devOut(ds.find(d => d.status === 'pending')),
      events: (E[e.uuid] ?? []).map(v => ({ id: Number(v.id), type: v.type, local_time: v.local_time, status: v.status, device_label: v.device_label, webauthn: v.webauthn, flags: v.flags ?? [], work_mode: v.work_mode })),
      leave: lv ? { leave_type: 'annual', half_day_period: half ? (lv.start_date === date && lv.start_period === 'pm' ? 'pm' : 'am') : null } : null,
      day: rec || set ? {
        check_in: punches.filter((p, i) => i % 2 === 0 && p).sort()[0]?.slice(0, 5) ?? null,
        check_out: punches.filter((p, i) => i % 2 === 1 && p).sort().at(-1)?.slice(0, 5) ?? null,
        source: !rec || rec.sha256.startsWith(PHONE_BATCH) ? 'phone' : 'excel', manual_lock: !!rec && !rec.sha256.startsWith(PHONE_BATCH),
      } : null,
    }
  })
  return { date, today: now.date, now: now.time.slice(0, 5), work_start: cfg.work_start, work_end: cfg.work_end, late_grace: Number(cfg.late_grace ?? 3), pm_start: cfg.pm_start ?? '13:30', am_end: cfg.am_end ?? '12:00', people, can_review: rev }
}

async function peopleList(ctx: Ctx) {
  await reviewer(ctx)
  const cfg = await office()
  const rows = (await db().query<any>(
    `SELECT e.uuid AS id, e.display_name AS full_name, e.employee_code, COALESCE(w.work_mode, 'office') AS work_mode, t.name AS department_name,
       COALESCE(w.wifi_only, false) AS wifi_only, w.wifi_only_reason, to_char(w.wifi_only_until, 'YYYY-MM-DD') AS wifi_only_until,
       (SELECT COUNT(*) FROM clock_domain_device a WHERE a.employee_id = e.uuid AND a.status = 'approved')::int AS devices,
       (SELECT COUNT(*) FROM clock_domain_device a WHERE a.employee_id = e.uuid AND a.status = 'pending')::int AS devices_pending,
       EXISTS (SELECT 1 FROM clock_domain_consent c WHERE c.employee_id = e.uuid) AS consent
     FROM people_domain_employee e LEFT JOIN people_domain_team t ON t.uuid = e.team_id LEFT JOIN clock_domain_workmode w ON w.employee_id = e.uuid
     WHERE ${ACTIVE()} ORDER BY e.employee_code`)).rows.sort((x: any, y: any) => cmpCode(x.employee_code, y.employee_code))
  // someone outside "Chấm từ mã" who registered a phone anyway stays listed, so HR can reset it (user 17/12/2026: MRE0)
  return rows.filter(r => codeRequired(r.employee_code, cfg.required_from_code) || r.devices > 0 || r.devices_pending > 0)
}
async function targetEmployee(id: string) {
  const r = (await db().query<{ uuid: string }>('SELECT uuid FROM people_domain_employee WHERE uuid = $1', [id])).rows[0]
  if (!r) throw notFound('Không tìm thấy nhân viên')
  return r.uuid
}
async function peopleMode(ctx: Ctx) {
  const me = await reviewer(ctx), mode = ctx.data?.work_mode
  if (!['office', 'remote'].includes(mode)) return msg(400, 'Hình thức không hợp lệ')
  const emp = await targetEmployee(ctx.params.id)
  // Security review 18/12/2026: like "Chỉ cần wifi", never for oneself (remote skips the office wifi), unless CEO.
  if (emp === me.uuid && me.rank !== 'ceo') return msg(403, 'Không tự đổi việc chấm công của chính mình. Hãy nhờ CEO.')
  await db().query(`INSERT INTO clock_domain_workmode (employee_id, work_mode, updated_at) VALUES ($1,$2,now())
    ON CONFLICT (employee_id) DO UPDATE SET work_mode = EXCLUDED.work_mode, updated_at = now()`, [emp, mode])
  await audit({ employee: emp, action: 'work_mode', json: { work_mode: mode }, by: me })
  return { ok: true }
}
/** HR's "Chỉ cần wifi" for one person: reason required, an end date (default 7 days), never for oneself (unless CEO). */
async function peopleWifiOnly(ctx: Ctx) {
  const me = await reviewer(ctx), b = ctx.data ?? {}
  const emp = await targetEmployee(ctx.params.id)
  if (emp === me.uuid && me.rank !== 'ceo') return msg(403, 'Không tự cho mình chấm bằng wifi. Hãy nhờ CEO.')
  const on = b.on === true, reason = String(b.reason ?? '').trim().slice(0, 300)
  if (on && reason.length < 5) return msg(400, 'Nhập lý do (ít nhất 5 ký tự), ví dụ: Hỏng điện thoại')
  const today = vnParts(new Date()).date
  const until = on ? (DATE_RE.test(String(b.until ?? '')) ? String(b.until) : vnParts(new Date(Date.now() + 7 * 86400000)).date) : null
  if (until && until < today) return msg(400, 'Ngày hết hạn đã qua')
  await db().query(`INSERT INTO clock_domain_workmode (employee_id, wifi_only, wifi_only_reason, wifi_only_until, wifi_only_by_id, updated_at) VALUES ($1,$2,$3,$4,$5,now())
    ON CONFLICT (employee_id) DO UPDATE SET wifi_only = EXCLUDED.wifi_only, wifi_only_reason = EXCLUDED.wifi_only_reason, wifi_only_until = EXCLUDED.wifi_only_until,
      wifi_only_by_id = EXCLUDED.wifi_only_by_id, updated_at = now()`, [emp, on, on ? reason : null, until, me.uuid])
  await audit({ employee: emp, action: on ? 'wifi_only_on' : 'wifi_only_off', json: { until }, reason, by: me })
  return { ok: true, wifi_only: on, until }
}
/** Removes one registered phone (the person's other phones stay); the person registers again on next open. */
async function deviceRemove(ctx: Ctx) {
  const me = await reviewer(ctx)
  const d = (await db().query<DeviceRow>(`SELECT ${DEVICE_COLS} FROM clock_domain_device WHERE id = $1`, [ctx.params.id])).rows[0]
  if (!d) return msg(404, 'Không tìm thấy thiết bị')
  // Security review 18/12/2026: removing one's own phone let the next phone be approved with no second person.
  if (d.employee_id === me.uuid && me.rank !== 'ceo') return msg(403, 'Không tự đổi việc chấm công của chính mình. Hãy nhờ CEO.')
  await db().query('DELETE FROM clock_domain_device WHERE id = $1', [d.id])
  await audit({ employee: d.employee_id, action: 'remove_device', json: { device: d.label, status: d.status }, reason: String(ctx.data?.reason ?? '').trim(), by: me })
  return { ok: true }
}
async function peopleReset(ctx: Ctx) {
  const me = await reviewer(ctx)
  const emp = await targetEmployee(ctx.params.id)
  if (emp === me.uuid && me.rank !== 'ceo') return msg(403, 'Không tự đổi việc chấm công của chính mình. Hãy nhờ CEO.')
  await db().query('DELETE FROM clock_domain_device WHERE employee_id = $1', [emp])
  await audit({ employee: emp, action: 'reset_devices', reason: String(ctx.data?.reason ?? ''), by: me })
  return { ok: true }
}

async function reviewList(ctx: Ctx) {
  await reviewer(ctx)
  const q = ctx.query, where: string[] = [], p: unknown[] = []
  if ((q.status ?? 'review') === 'review') where.push("ev.status = 'review'")
  if (DATE_RE.test(q.date_from ?? '')) { p.push(q.date_from); where.push(`ev.local_date >= $${p.length}`) }
  if (DATE_RE.test(q.date_to ?? '')) { p.push(q.date_to); where.push(`ev.local_date <= $${p.length}`) }
  if (q.employee_id && /^[0-9a-f-]{36}$/.test(q.employee_id)) { p.push(q.employee_id); where.push(`ev.employee_id = $${p.length}`) }
  const rows = (await db().query<any>(
    `SELECT ${eventCols('ev.')}, e.display_name AS full_name, e.employee_code
     FROM clock_domain_event ev JOIN people_domain_employee e ON e.uuid = ev.employee_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ev.id DESC LIMIT 300`, p)).rows
    // newest 300, shown by ERP code (MRE0 → MRE…), then newest day first (user 17/12/2026)
    .sort((x: any, y: any) => cmpCode(x.employee_code, y.employee_code) || String(y.local_date).localeCompare(String(x.local_date)) || y.id - x.id)
  return {
    items: rows.map(r => ({ ...shapeEvent(r), full_name: r.full_name, employee_code: r.employee_code, employee_id: r.employee_id, device_label: r.device_label, ip: r.ip, lat: null, lng: null, accuracy: null })),
    flag_text: FLAG_TEXT,
  }
}
async function reviewDecide(ctx: Ctx) {
  const me = await reviewer(ctx)
  const ev = (await db().query<EventRow>(`SELECT ${EVENT_COLS} FROM clock_domain_event WHERE id = $1`, [ctx.params.id])).rows[0]
  if (!ev) return msg(404, 'Không tìm thấy')
  const decision = ctx.data?.decision, note = String(ctx.data?.note ?? '').trim().slice(0, 300)
  if (!['approve', 'reject'].includes(decision)) return msg(400, 'Quyết định không hợp lệ')
  if (decision === 'reject' && !note) return msg(400, 'Nhập lý do khi từ chối')
  if (ev.employee_id === me.uuid && me.rank !== 'ceo') return msg(403, 'Không tự duyệt chấm công của mình. Hãy nhờ CEO duyệt.')
  await db().query('UPDATE clock_domain_event SET status = $2, review_by_id = $3, review_at = now(), review_note = $4 WHERE id = $1',
    [ev.id, decision === 'approve' ? 'approved' : 'rejected', me.uuid, note || null])
  await recomputeDay(ev.employee_id, ev.local_date, (ctx.user as any).id ?? null)
  await audit({ employee: ev.employee_id, date: ev.local_date, action: 'review_' + decision, json: { event_id: Number(ev.id) }, reason: note, by: me })
  if (decision === 'reject') {
    try {
      await notify_many({ recipients: [{ uuid: ev.employee_id } as any], kind: 'attendance', title: '🕒 Một lần chấm công của bạn bị từ chối', body: `${ev.local_date} ${ev.local_time.slice(0, 5)}: ${note}`, target_type: 'attendance_clock' })
    } catch { /* best effort */ }
  }
  return { ok: true }
}

async function photo(ctx: Ctx) {
  const me = await get_actor_employee(ctx.user)
  const ev = (await db().query<{ employee_id: string; photo: Buffer | null }>('SELECT employee_id, photo FROM clock_domain_event WHERE id = $1', [ctx.params.id])).rows[0]
  if (!ev || !ev.photo) return msg(404, 'Không có ảnh (có thể đã quá 90 ngày)')
  if (!isReviewer(ctx, me) && ev.employee_id !== me.uuid) return msg(403, 'Không có quyền xem ảnh này')
  return rawResponse(200, Buffer.from(ev.photo), 'image/jpeg', { 'cache-control': 'private, max-age=300' })
}

async function auditList(ctx: Ctx) {
  await reviewer(ctx)
  await purgeOldPhotos()
  return (await db().query<any>(
    `SELECT a.id, a.employee_id, to_char(a.date, 'YYYY-MM-DD') AS date, a.action, a.new_json, a.reason, a.by_name,
       to_char(a.at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD HH24:MI') AS at, e.display_name AS full_name
     FROM clock_domain_audit a LEFT JOIN people_domain_employee e ON e.uuid = a.employee_id
     WHERE $1::boolean OR a.action NOT IN ('sheet_cell', 'sheet_total', 'sheet_time') OR NOT ${byAdmin('a.by_id')} ORDER BY a.id DESC LIMIT 200`, [!!(ctx.user as any).is_superuser])).rows.map(r => {
    const j = typeof r.new_json === 'string' ? JSON.parse(r.new_json) : r.new_json
    // HR's own change keeps the mark it replaced, not the reason written there
    if (r.action === 'sheet_cell' && !(ctx.user as any).is_superuser && j?.from) j.from = { mark: j.from.mark }
    return { ...r, new_json: j, id: Number(r.id) }
  })
}

async function verifyChain(ctx: Ctx) {
  await reviewer(ctx)
  const rows = (await db().query<EventRow>(`SELECT ${EVENT_COLS} FROM clock_domain_event ORDER BY id`)).rows
  let prev = '', broken: number | null = null
  for (const r of rows) {
    const h = eventHash(prev, { ...r, server_ts: new Date(r.server_ts).toISOString() })
    if (r.prev_hash !== prev || r.hash !== h) { broken = Number(r.id); break }
    prev = r.hash
  }
  return { ok: broken === null, events: rows.length, first_broken_event: broken }
}

/** "Lịch sử" (like Lark): the actor's own month, one row per day, from the month attendance (phone or HR Excel), the
 *  phone punches, approved leave and public holidays. Late / early use Thiết lập (vào ca + cho phép muộn / hết ca; default 08:03 / 17:30),
 *  so the numbers match "Nghỉ & Công". A day with nothing is "none" (not counted as absent). Own data only. */
/** Paid leave (user, 16/12/2026): 1 day a month for "Chính thức" staff only; every approved leave uses it. The current
 *  employment status decides. ADR-0164: from CARRY_POLICY.from the unused days carry on (leave_balance.ts, leaveOpenings). */
export const LEAVE_POLICY = { perMonth: 1, carryOver: false, statuses: ['official'] as string[] }
export function leaveAllowance(status: string, used: number) {
  const quota = LEAVE_POLICY.statuses.includes(status) ? LEAVE_POLICY.perMonth : 0
  return { quota, left: Math.max(0, quota - used), over: Math.max(0, used - quota) }
}

type SheetTime = { employee_id: string; date: string; time_in: string | null; time_out: string | null; note: string }
/** The Vào / Ra the Administrator set, by `person|date`: they win over the phone, HR's Excel and an approved giải trình. */
async function sheetTimes(ids: string[], from: string, to: string): Promise<Map<string, SheetTime>> {
  return new Map((await db().query<SheetTime>(
    "SELECT employee_id, to_char(date, 'YYYY-MM-DD') AS date, time_in, time_out, note FROM clock_domain_sheettime WHERE employee_id = ANY($1::uuid[]) AND date BETWEEN $2 AND $3", [ids, from, to])).rows.map(r => [`${r.employee_id}|${r.date}`, r]))
}

type LeaveRow = { employee_id: string; start_date: string; end_date: string; start_period: string; end_period: string; status: string }
/** One month of days for several people, with the same rules as "Lịch sử" (one query per table, not per person).
 *  `without` = a request to leave out, as if it were cancelled (cancelEffect). */
async function monthDays(ids: string[], month: string, today: string, statusOf: (id: string) => string = () => 'official', without: string | null = null) {
  const [y, m] = month.split('-').map(Number), last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const from = `${month}-01`, to = `${month}-${String(last).padStart(2, '0')}`, rule = shiftRule(await office())
  const evs = (await db().query<EventRow & { employee_id: string }>(`SELECT ${EVENT_COLS}, employee_id FROM clock_domain_event WHERE employee_id = ANY($1) AND local_date BETWEEN $2 AND $3 ORDER BY server_ts, id`, [ids, from, to])).rows
  const recs = (await db().query<{ employee_id: string; date: string; data: any; sha256: string }>(
    `SELECT r.employee_id, to_char(r.date, 'YYYY-MM-DD') AS date, r.data, b.sha256 FROM leave_domain_attendancerecord r JOIN leave_domain_attendanceimport b ON b.uuid = r.batch_id
     WHERE r.employee_id = ANY($1) AND r.date BETWEEN $2 AND $3`, [ids, from, to])).rows
  // approved leave counts; pending leave is shown apart (it adds once approved), like "Nghỉ & Công"
  const lvs = (await db().query<LeaveRow>(
    `SELECT requester_id AS employee_id, to_char(start_date, 'YYYY-MM-DD') start_date, to_char(end_date, 'YYYY-MM-DD') end_date, start_period, end_period, status FROM leave_domain_leaverequest
     WHERE requester_id = ANY($1) AND status IN ('approved', 'pending') AND kind = 'leave' AND start_date <= $3 AND end_date >= $2 AND ($4::uuid IS NULL OR uuid <> $4) ORDER BY status`, [ids, from, to, without])).rows
  // an approved "Xin về sớm" of a day: leaving early that day costs nothing (17/12, user): no early minutes, no half-day cut
  const earlyOk = new Set((await db().query<{ employee_id: string; date: string }>(
    `SELECT requester_id AS employee_id, to_char(start_date, 'YYYY-MM-DD') AS date FROM leave_domain_leaverequest
     WHERE requester_id = ANY($1) AND status = 'approved' AND kind = 'early' AND start_date BETWEEN $2 AND $3 AND ($4::uuid IS NULL OR uuid <> $4)`, [ids, from, to, without])).rows.map(r => `${r.employee_id}|${r.date}`))
  // an approved "Xin đi muộn" of a day (18/12, user): still late, but "có phép" (m) in Bảng công instead of "không phép" (mk)
  const lateOk = new Set((await db().query<{ employee_id: string; date: string }>(
    `SELECT requester_id AS employee_id, to_char(start_date, 'YYYY-MM-DD') AS date FROM leave_domain_leaverequest
     WHERE requester_id = ANY($1) AND status = 'approved' AND kind = 'late' AND start_date BETWEEN $2 AND $3 AND ($4::uuid IS NULL OR uuid <> $4)`, [ids, from, to, without])).rows.map(r => `${r.employee_id}|${r.date}`))
  const hols = (await db().query<{ date: string; name: string }>(
    "SELECT to_char(date, 'YYYY-MM-DD') AS date, name FROM leave_domain_publicholiday WHERE is_active AND date BETWEEN $1 AND $2", [from, to])).rows
  const holSet = new Set(hols.map(h => h.date)), times = await sheetTimes(ids, from, to)
  // ADR-0164: company days (công credit / paid leave / off) and confirmed remote days
  const cdays = await loadCompanyDays(from, to), remote = await remoteDays(ids, from, to)
  const dates = Array.from({ length: last }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`), wdOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay()
  // a company day with công is a holiday for the people it covers: it uses no leave
  const holOf = (status: string, id: string) => cdays.length ? new Set([...holSet, ...dates.filter(d => companyEffect(cdays, d, wdOf(d), status, id)?.kind === 'credit')]) : holSet
  // công chuẩn of the month: working weekdays, no holiday, no company day with công
  // (a day for named people only lowers the công chuẩn of those people, not the one Bảng công shows for everyone)
  const scheduledFor = (id?: string) => Number(leaveWorkdays(from, to, new Set([...holSet, ...dates.filter(d => cdays.some(c => c.mode !== 'leave' && c.start_date <= d && c.end_date >= d && (hasGroup(c) || (!!id && c.people.includes(id)))))])).toString())
  const people = new Map(ids.map(id => {
    const mine = lvs.filter(l => l.employee_id === id), myRecs = recs.filter(r => r.employee_id === id), myEvs = evs.filter(v => v.employee_id === id)
    const group = statusOf(id) === 'probation' ? 'probation' : 'official', myHol = holOf(group, id)
    /** The leave share of one day with the leave module's own rule (working weekdays, no holiday, half days). */
    const leaveOn = (date: string) => {
      for (const l of mine) {
        if (l.start_date > date || l.end_date < date) continue
        const days = Number(leaveWorkdays(date, date, myHol, l.start_date === date ? l.start_period : 'am', l.end_date === date ? l.end_period : 'pm').toString())
        if (days > 0) return { days, pending: l.status !== 'approved', half_day_period: days === 1 ? null : (l.start_date === date && l.start_period === 'pm' ? 'pm' : 'am') }
      }
      return null
    }
    const sum = { workdays: 0, late: 0, late_minutes: 0, early: 0, early_minutes: 0, missing: 0, leave: 0, leave_pending: 0, pending: myEvs.filter(v => v.status === 'review').length }
    const days = Array.from({ length: last }, (_, i) => {
      const date = `${month}-${String(i + 1).padStart(2, '0')}`
      const weekday = new Date(`${date}T00:00:00Z`).getUTCDay() // 0 = Sunday
      const recorded = myRecs.find(r => r.date === date), set = times.get(`${id}|${date}`)
      // times the Administrator set are read like punches: công, muộn / sớm and the mark come from them, not from the file
      const rec = set ? { data: { punches: [set.time_in, set.time_out], workdays: null, hours: null } as any, sha256: PHONE_BATCH } : recorded
      const punches: (string | null)[] = rec?.data?.punches ?? []
      const was = (side: number) => (recorded?.data?.punches as (string | null)[] ?? []).filter((p, k) => k % 2 === side && p).sort() as string[]
      const ins = punches.filter((p, k) => k % 2 === 0 && p).sort() as string[], outs = punches.filter((p, k) => k % 2 === 1 && p).sort() as string[]
      const check_in = ins[0]?.slice(0, 5) ?? null, check_out = outs.at(-1)?.slice(0, 5) ?? null
      const ce = companyEffect(cdays, date, weekday, group, id), own = leaveOn(date)
      // "Trừ ngày phép": the company day is a full day of approved leave, unless the person already has one that day
      const lv = ce?.kind === 'leave' && !(own && !own.pending && own.days >= 1) ? { days: 1, pending: false, half_day_period: null } : own
      // an approved half-day leave takes that half off, so the other half alone is measured (17/12)
      const leaveOff = lv && !lv.pending && lv.days === 0.5 ? lv.half_day_period as 'am' | 'pm' : null
      const phone = !!rec && rec.sha256.startsWith(PHONE_BATCH)
      const t = rec ? timing(punches, rec.data?.workdays ?? null, rule, leaveOff) : null
      const earlyExcused = !!check_out && earlyOk.has(`${id}|${date}`)
      const off0 = check_in && check_out ? t?.off ?? null : null
      const off = earlyExcused && off0 === 'pm' ? null : off0 // an excused early leave does not cost the afternoon
      // any late / early second counts (as the month sheet does); minutes are rounded up for display
      let late = t?.late_minutes ? Math.ceil(Number(t.late_minutes)) : 0, early = !earlyExcused && t?.early_minutes ? Math.ceil(Number(t.early_minutes)) : 0
      // an Excel day HR has marked: HR's mark says late / early or not (HR counts from 08:03, forgives a broken machine…), so
      // the counts and the late fine are the ones of HR's sheet, also on a day without clock times
      const [hrLate, hrEarly] = rec && !phone && mark_credit(rec.data?.hr_daily_mark) !== null ? mark_flags(rec.data.hr_daily_mark) : [null, null]
      if (hrLate !== null) late = hrLate ? Math.max(1, late) : 0
      if (hrEarly !== null) early = hrEarly && !earlyExcused ? Math.max(1, early) : 0
      const hol = hols.find(h => h.date === date) ?? (ce?.kind === 'credit' ? { name: ce.name } : undefined)
      let status: string
      if (date > today) status = hol ? 'holiday' : lv && !lv.pending ? 'leave' : 'future'
      else if (!check_in && !check_out) status = lv && !lv.pending ? 'leave' : hol ? 'holiday' : 'none'
      else if (!check_in) status = 'missing_in'
      else if (!check_out) status = date === today ? 'working' : 'missing_out'
      else status = late > 0 ? (early > 0 ? 'late_early' : 'late') : early > 0 ? 'early' : 'ok'
      // the day's "công": HR Excel gives it (may be 0.5); a phone day is worked out from its punches and half-day leave
      // HR's mark of an Excel day decides its công (Bảng công shows that mark); without one, the clock file's own figure
      const hrCredit = rec && !phone ? mark_credit(rec.data?.hr_daily_mark) : null
      const wd = hrCredit ?? Number(rec?.data?.workdays)
      const excelWorkdays = phone ? (check_in && check_out ? dayWorkdays(off) : null)
        : hrCredit !== null || (rec && Number.isFinite(wd) && rec.data?.workdays !== null && rec.data?.workdays !== '') ? wd : null
      if (ce?.kind === 'credit') { /* công of the day is the company day's credit, whatever was punched */ }
      else if (excelWorkdays !== null) sum.workdays += excelWorkdays
      else if (check_in && check_out) sum.workdays += 1
      if ((check_in || hrLate) && late > 0) { sum.late++; sum.late_minutes += check_in ? late : 0 }
      if ((check_out || hrEarly) && early > 0) { sum.early++; sum.early_minutes += check_out ? early : 0 }
      if (status === 'missing_in' || status === 'missing_out') sum.missing++
      if (lv) { if (lv.pending) sum.leave_pending += lv.days; else sum.leave += lv.days }
      return {
        date, weekday, status, check_in, check_out, late_minutes: check_in ? late : 0, hr_late: hrLate === true, early_minutes: check_out ? early : 0, early_excused: earlyExcused, late_ok: lateOk.has(`${id}|${date}`), early_ok: earlyExcused && Number(t?.early_minutes ?? 0) > 0,
        hours: rec?.data?.hours ?? null, source: rec ? (phone ? 'phone' : 'excel') : null, off,
        ...(set ? { punched: { in: was(0)[0]?.slice(0, 5) ?? null, out: was(1).at(-1)?.slice(0, 5) ?? null }, time_note: set.note } : {}),
        leave: lv,
        holiday: hol?.name ?? ce?.name ?? null, holiday_credit: ce?.kind === 'credit' ? ce.credit : null, company: ce?.kind ?? null, remote: remote.has(`${id}|${date}`), remote_half: remoteHalf(remote.get(`${id}|${date}`)),
        workdays: excelWorkdays, hr_mark: typeof rec?.data?.hr_daily_mark === 'string' ? rec.data.hr_daily_mark as string : null,
        events: myEvs.filter(v => v.local_date === date).map(v => ({ id: Number(v.id), type: v.type, local_time: v.local_time, status: v.status, review_note: v.review_note, flags: v.flags ?? [] })),
      }
    })
    return [id, { days, sum }] as const
  }))
  return { from, to, last, hols, holSet, scheduledFor, people }
}

/** ADR-0171: how many days of `month` each person on the attendance list came in late (the "muộn" count of Bảng công:
 *  past the allowed minutes, with or without an approved "Đến muộn" request). Only people with at least one. */
export async function lateCounts(month: string, today: string): Promise<{ uuid: string; employee_code: string; display_name: string; team_name: string | null; late: number }[]> {
  const cfg = await office()
  const people = (await db().query<{ uuid: string; employee_code: string; display_name: string; team_name: string | null; status: string }>(
    `SELECT e.uuid, e.employee_code, e.display_name, t.name AS team_name, e.employment_status AS status
     FROM people_domain_employee e LEFT JOIN people_domain_team t ON t.uuid = e.team_id WHERE ${ACTIVE()} AND e.rank <> 'ceo'`)).rows
    .filter(p => codeRequired(p.employee_code, cfg.required_from_code))
  if (!people.length) return []
  const statusOf = new Map(people.map(p => [p.uuid, p.status]))
  const md = await monthDays(people.map(p => p.uuid), month, today, id => statusOf.get(id) ?? 'official')
  return people.map(({ status: _status, ...p }) => ({ ...p, late: md.people.get(p.uuid)?.sum.late ?? 0 })).filter(p => p.late > 0)
}

/** Paid leave each person has when `month` opens (ADR-0164): carried from the earlier months of the year from
 *  CARRY_POLICY.from on. What an earlier month used is what its Bảng công marks used (monthMarks), so the two always
 *  agree: an approved leave day on which the person came to work is x and uses nothing (user, 18/12/2026).
 *  "Official since" is the first promotion in the employment transitions, when there is one. */
async function leaveOpenings(people: { uuid: string; status: string }[], month: string, today: string) {
  const official = people.filter(p => LEAVE_POLICY.statuses.includes(p.status)).map(p => p.uuid), year = month.slice(0, 4), m = Number(month.slice(5, 7))
  let since = new Map<string, string>()
  const takes = new Map<string, number[]>(official.map(id => [id, []]))
  const openingOf = (id: string, at: string) => leaveOpening({ month: at, official: takes.has(id), officialSince: since.get(id) ?? null, takes: takes.get(id) ?? [] })
  if (month >= CARRY_POLICY.from && official.length) {
    since = new Map((await db().query<{ employee_id: string; d: string }>(
      `SELECT employee_id, to_char(min(effective_at AT TIME ZONE 'Asia/Ho_Chi_Minh'), 'YYYY-MM-DD') AS d FROM people_domain_employmenttransition
       WHERE to_status = 'official' AND employee_id = ANY($1) GROUP BY employee_id`, [official])).rows.map(r => [r.employee_id, r.d]))
    const earlier = Array.from({ length: m - 1 }, (_, k) => `${year}-${String(k + 1).padStart(2, '0')}`)
    if (earlier.length) {
      const joined = new Map((await db().query<{ uuid: string; d: string | null }>(
        "SELECT uuid, to_char(joined_on, 'YYYY-MM-DD') AS d FROM people_domain_employee WHERE uuid = ANY($1)", [official])).rows.map(r => [r.uuid, r.d]))
      const edits = new Map<string, SheetEdit[]>()
      for (const e of (await db().query<SheetEdit>(
        "SELECT employee_id, to_char(date, 'YYYY-MM-DD') AS date, mark, note, source FROM clock_domain_sheetcell WHERE employee_id = ANY($1) AND date >= $2 AND date < $3", [official, `${year}-01-01`, `${month}-01`])).rows)
        edits.set(e.employee_id, [...(edits.get(e.employee_id) ?? []), e])
      const months = await Promise.all(earlier.map(at => monthDays(official, at, today)))
      for (const id of official) earlier.forEach((at, k) => {
        const opening = openingOf(id, at).opening
        const { left } = monthMarks(months[k].people.get(id)!.days, { probation: false, joined_on: joined.get(id) ?? null, t3: new Set(), opening, today, edits: (edits.get(id) ?? []).filter(e => e.date.startsWith(at)) })
        takes.get(id)!.push(opening - left)
      })
    }
  }
  return new Map(people.map(p => [p.uuid, openingOf(p.uuid, month)]))
}

async function myMonth(ctx: Ctx) {
  const me = await actor(ctx), now = vnParts(new Date())
  // HR / CEO: anyone; Leader: people of their Teams; everyone else (or anyone out of reach): their own month
  let e: { uuid: string; display_name: string; employee_code: string; employment_status: string } = me
  const want = String(ctx.query.employee ?? '')
  if (/^[0-9a-f-]{36}$/i.test(want) && want !== me.uuid) {
    const t = (await db().query<{ uuid: string; display_name: string; employee_code: string; team_id: string | null; employment_status: string }>(
      'SELECT uuid, display_name, employee_code, team_id, employment_status FROM people_domain_employee WHERE uuid = $1', [want])).rows[0]
    if (t && (isReviewer(ctx, me) || (t.team_id && (await ledTeams(me)).includes(t.team_id)))) e = t
  }
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(ctx.query.month ?? '')) ? String(ctx.query.month) : now.date.slice(0, 7)
  const md = await monthDays([e.uuid], month, now.date, () => e.employment_status)
  const { days: full, sum } = md.people.get(e.uuid)!
  // ADR-0164: có phép / không phép and the paid leave come from the very marks Bảng công shows for this person
  const probation = e.employment_status === 'probation', bal = (await leaveOpenings([{ uuid: e.uuid, status: e.employment_status }], month, now.date)).get(e.uuid)!
  const joined = (await db().query<{ d: string | null }>("SELECT to_char(joined_on, 'YYYY-MM-DD') AS d FROM people_domain_employee WHERE uuid = $1", [e.uuid])).rows[0]?.d ?? null
  const edits = (await db().query<SheetEdit>(
    "SELECT employee_id, to_char(date, 'YYYY-MM-DD') AS date, mark, note, source FROM clock_domain_sheetcell WHERE employee_id = $1 AND date BETWEEN $2 AND $3", [e.uuid, md.from, md.to])).rows
  const typed = new Map((await db().query<{ field: string; value: string }>(
    "SELECT field, value FROM clock_domain_sheettotal WHERE employee_id = $1 AND month = $2 AND field IN ('np', 'off_np')", [e.uuid, md.from])).rows.map(r => [r.field, Number(r.value)]))
  const { marks, left } = monthMarks(full, { probation, joined_on: joined, t3: probation ? firstThree(joined, md.holSet) : new Set(), opening: bal.opening, today: now.date, edits })
  const markOf = new Map(marks.map(x => [x.d.date, x.mark])), cutoff = md.to < now.date ? md.to : now.date
  const counted = marks.filter(x => x.d.date <= cutoff && x.d.weekday !== 0)
  const paid = bal.opening - left
  // a leave day worked after all (Bảng công counts the whole day) is not leave beyond the balance either
  const worked = marks.filter(x => x.d.leave && !x.d.leave.pending && x.d.leave.days >= 1 && FULL_DAY_MARKS.includes(x.mark)).length
  const days = full.map(({ workdays: _w, hr_mark: _h, hr_late: _l, punched: _p, time_note: _t, ...d }) => ({ ...d, absent_np: markOf.get(d.date) === 'KP' }))
  return {
    month, today: now.date, employee: { id: e.uuid, name: e.display_name || e.employee_code, code: e.employee_code, employment_status: e.employment_status }, days,
    summary: {
      ...sum, scheduled: md.scheduledFor(e.uuid), leave_quota: bal.opening, leave_left: left, leave_over: Math.max(0, sum.leave - worked - paid), leave_earned: bal.earned, leave_used: bal.used + paid,
      np: typed.get('np') ?? counted.filter(x => x.mark === 'mk' || x.mark === 'sk').length, off_np: typed.get('off_np') ?? counted.filter(x => x.mark === 'KP').length,
      // ADR-0171: the month's late fine so far and what one more late day would cost; null before the rule started
      late_fine: month >= LATE_FINE_START ? fine_for(sum.late) : null, late_fine_next: month >= LATE_FINE_START ? late_fine_step(sum.late + 1) : null,
    },
  }
}

// ---------------------------------------------------------------- Bảng công (lưới tháng theo mẫu Sheet HR, 16/12/2026)
/** Marks HR may set on a day; the screen keeps the same catalogue (AttendanceSheet MARKS) with what each one credits. */
export const SHEET_MARKS = ['x', 'x/2', 'm', 'mk', 's', 'sk', 'm/s', 'P', 'P/2', 'KP', 'L', 'tv', 'tv/2', 't3', '?', '0'] as const
/** Marks of a day worked in full. */
const FULL_DAY_MARKS: string[] = ['x', 'm', 'mk', 's', 'sk', 'm/s']
const MARK_ALIAS: Record<string, string> = { 'p': 'P', 'p/2': 'P/2', 'l': 'L', 's/m': 'm/s', 'k/2': 'x/2', 'kp': 'KP' }
/** Có phép / không phép (user, 18/12/2026): late or early with an approved request is m / s, without one mk / sk; a past
 *  working day with no punch and no approved leave is KP (nghỉ không phép), from `from` on (earlier days stay as they were). */
export const ABSENCE_POLICY = { from: '2026-12-22' } // the day everyone started clocking in on ERP (user, 25/12/2026)
/** HR's own Excel mark of a day, when it is one the sheet knows. */
const excelMark = (m: string | null) => { if (!m) return null; const k = m.trim(); const v = MARK_ALIAS[k.toLowerCase()] ?? k.toLowerCase(); return (SHEET_MARKS as readonly string[]).includes(v) ? v : null }

/** The first three working days (Mon–Sat, no holiday) from the join date: "Thử việc 3 ngày đầu". */
export function firstThree(joined: string | null, holidays: Set<string>): Set<string> {
  const out = new Set<string>()
  if (!joined) return out
  for (let d = new Date(`${joined}T00:00:00Z`); out.size < 3; d = new Date(d.getTime() + 86400000)) {
    const date = d.toISOString().slice(0, 10)
    if (d.getUTCDay() !== 0 && !holidays.has(date)) out.add(date)
  }
  return out
}

type SheetDayIn = { date: string; weekday: number; status: string; leave: { days: number; pending: boolean } | null; workdays: number | null; hr_mark: string | null; late_ok?: boolean; early_ok?: boolean
  /** ADR-0164: what a company day means for this person that day (companyEffect kind) */
  company?: 'credit' | 'leave' | 'off' | null }
/** What ERP writes in one day's cell. Paid leave uses the month's allowance (LEAVE_POLICY) in date order. */
export function autoMark(d: SheetDayIn, o: { probation: boolean; t3: boolean; quota: { left: number }; today?: string }): string {
  const excel = excelMark(d.hr_mark)
  if (excel) { if (excel === 'P') o.quota.left -= 1; else if (excel === 'P/2') o.quota.left -= 0.5; return excel }
  if (d.company === 'credit') return 'L' // a company day with công: L whatever was punched (ADR-0164)
  if (d.status === 'future' || d.weekday === 0) return d.status === 'holiday' ? 'L' : ''
  if (d.status === 'holiday') return 'L'
  const lv = d.leave && !d.leave.pending ? d.leave.days : 0
  if (d.status === 'leave' && lv >= 1) { if (!o.probation && o.quota.left >= 1) { o.quota.left -= 1; return 'P' } return '' }
  const worked: Record<string, string> = { ok: d.early_ok ? 's' : 'x', working: 'x', late: d.late_ok ? 'm' : 'mk', early: 'sk', late_early: 'm/s', missing_in: '?', missing_out: '?' }
  let mark = worked[d.status] ?? ''
  if (d.status === 'none' && !lv && !d.company && d.date >= ABSENCE_POLICY.from && !!o.today && d.date < o.today) return 'KP'
  if (mark && mark !== '?' && d.workdays === 0) return lv >= 0.5 && !o.probation && o.quota.left >= 0.5 ? (o.quota.left -= 0.5, 'P/2') : '0'
  if (!mark) return lv === 0.5 && !o.probation && o.quota.left >= 0.5 ? (o.quota.left -= 0.5, 'P/2') : ''
  if (mark !== '?' && (lv === 0.5 || d.workdays === 0.5)) {
    if (lv === 0.5 && !o.probation && o.quota.left >= 0.5) { o.quota.left -= 0.5; return 'P/2' }
    mark = 'x/2'
  }
  if (o.probation && mark !== '?') return o.t3 ? 't3' : mark === 'x/2' ? 'tv/2' : 'tv'
  return mark
}

type SheetEdit = { employee_id: string; date: string; mark: string; note: string; source: string; by_admin?: boolean }
/** Was it the Administrator? User 26/12/2026: what the Administrator changes on Bảng công is silent — no reason asked, no
 *  "HR đã sửa" dot, note or Nhật ký line for ANYONE (the Administrator included), and nothing written to clock_domain_audit.
 *  The day simply shows the new mark / time as if it had always been so. HR / CEO edits are unchanged (dot, reason, audit). */
const byAdmin = (col: string) => `EXISTS (SELECT 1 FROM people_domain_employee x JOIN auth_user u ON u.id = x.identity_user_id WHERE x.uuid = ${col} AND u.is_superuser)`
/** One person's Bảng công marks of a month in date order: what ERP fills in, or HR's own mark of the day when there is
 *  one. HR's mark also decides the paid leave of that day (P = 1, P/2 = 0.5, anything else = none). `left` = paid leave
 *  still there after the month. Bảng công and Lịch sử both read this, so they always agree. */
export function monthMarks<D extends SheetDayIn>(days: D[], o: { probation: boolean; joined_on: string | null; t3: Set<string>; opening: number; today: string; edits: SheetEdit[] }) {
  const quota = { left: o.opening }, edited = new Map(o.edits.map(e => [e.date, e])), marks: { d: D; auto: string; edit?: SheetEdit; mark: string }[] = []
  for (const d of days) {
    if (o.joined_on && d.date < o.joined_on) continue
    const before = quota.left, auto = autoMark(d, { probation: o.probation, t3: o.t3.has(d.date), quota, today: o.today }), edit = edited.get(d.date)
    if (edit) quota.left = Math.max(0, before - (edit.mark === 'P' ? 1 : edit.mark === 'P/2' ? 0.5 : 0))
    marks.push({ d, auto, edit, mark: edit ? edit.mark : auto })
  }
  return { marks, left: quota.left }
}

/** Hủy đơn: what Bảng công and phép of the person become without this approved request. The days turning không phép
 *  come first; else the paid leave that comes back; null when nothing changes (they worked that day, HR set the day…). */
export async function cancelEffect(lr: { uuid: string; requester_id: string; start_date: string; end_date: string; kind?: string | null }): Promise<{ refund: number } | { unpermitted: true } | null> {
  if (lr.kind === 'remote' || lr.kind === 'out') return null
  const today = vnParts(new Date()).date, id = lr.requester_id
  const e = (await db().query<{ status: string; joined_on: string | null }>("SELECT employment_status AS status, to_char(joined_on, 'YYYY-MM-DD') AS joined_on FROM people_domain_employee WHERE uuid = $1", [id])).rows[0]
  const probation = e.status === 'probation'
  /** half a day off without approved leave (Lịch sử: "Nghỉ buổi sáng · không phép") */
  const halfOff = (d: { off?: string | null; leave: { pending: boolean } | null }) => !!d.off && !(d.leave && !d.leave.pending)
  let refund = 0
  for (let month = lr.start_date.slice(0, 7); month <= lr.end_date.slice(0, 7); month = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1)).toISOString().slice(0, 7)) {
    const opening = (await leaveOpenings([{ uuid: id, status: e.status }], month, today)).get(id)!.opening
    const edits = (await db().query<SheetEdit>("SELECT employee_id, to_char(date, 'YYYY-MM-DD') AS date, mark, note, source FROM clock_domain_sheetcell WHERE employee_id = $1 AND to_char(date, 'YYYY-MM') = $2", [id, month])).rows
    const read = async (without: string | null) => {
      const md = await monthDays([id], month, today, () => e.status, without)
      return monthMarks(md.people.get(id)!.days, { probation, joined_on: e.joined_on, t3: probation ? firstThree(e.joined_on, md.holSet) : new Set(), opening, today, edits })
    }
    const before = await read(null), after = await read(lr.uuid)
    for (const [i, x] of after.marks.entries()) {
      const was = before.marks[i]
      if (x.d.date < lr.start_date || x.d.date > lr.end_date || x.edit) continue
      if ((x.mark !== was.mark && ['KP', 'mk', 'sk'].includes(x.mark)) || (halfOff(x.d) && !halfOff(was.d))) return { unpermitted: true }
    }
    refund += after.left - before.left
  }
  return refund > 0 ? { refund } : null
}

export interface SheetPersonIn {
  uuid: string
  code: string
  name: string
  title: string
  team: string | null
  block: string
  market: string
  status: string
  joined_on: string | null
}

export async function sheetRows(people: SheetPersonIn[], month: string, today: string, seesAdmin = false) {
  const ids = people.map(p => p.uuid)
  const statusOf = new Map(people.map(p => [p.uuid, p.status]))
  const md = await monthDays(ids, month, today, id => statusOf.get(id) ?? 'official')
  const openings = await leaveOpenings(people, month, today)
  const edits = ids.length ? (await db().query<SheetEdit>(
    `SELECT employee_id, to_char(date, 'YYYY-MM-DD') AS date, mark, note, source, ${byAdmin('c.by_id')} AS by_admin FROM clock_domain_sheetcell c WHERE employee_id = ANY($1) AND date BETWEEN $2 AND $3`,
    [ids, md.from, md.to])).rows : []
  const typed = ids.length ? (await db().query<{ employee_id: string; field: string; value: string; by_admin: boolean }>(
    `SELECT employee_id, field, value, ${byAdmin('c.by_id')} AS by_admin FROM clock_domain_sheettotal c WHERE employee_id = ANY($1) AND month = $2`, [ids, md.from])).rows : []
  const editsOf = new Map<string, SheetEdit[]>()
  for (const e of edits) editsOf.set(e.employee_id, [...(editsOf.get(e.employee_id) ?? []), e])
  // the span HR kept the marks of (Sheet / Excel): there, a day left blank for someone on HR's list is a day away
  const hr = (await db().query<{ from: string | null; to: string | null }>(
    `SELECT to_char(min(d), 'YYYY-MM-DD') AS from, to_char(max(d), 'YYYY-MM-DD') AS to FROM (
       SELECT date AS d FROM clock_domain_sheetcell WHERE source = 'sheet' AND date BETWEEN $1 AND $2
       UNION ALL SELECT r.date FROM leave_domain_attendancerecord r JOIN leave_domain_attendanceimport b ON b.uuid = r.batch_id WHERE b.sha256 NOT LIKE 'phone%' AND r.date BETWEEN $1 AND $2) x`, [md.from, md.to])).rows[0]
  const offs = new Map<string, Record<string, string | null>>()
  const lates = new Map<string, Set<string>>()
  const rows = people.map(p => {
    const { days } = md.people.get(p.uuid)!, probation = p.status === 'probation'
    const t3 = probation ? firstThree(p.joined_on, md.holSet) : new Set<string>()
    const cells: Record<string, { mark: string; away?: boolean; credit?: number; edited?: boolean; note?: string; check_in: string | null; check_out: string | null; punched?: { in: string | null; out: string | null } }> = {}
    const cellOffs: Record<string, string | null> = {}
    const cellLates = new Set<string>()
    const { marks } = monthMarks(days, { probation, joined_on: p.joined_on, t3, opening: openings.get(p.uuid)!.opening, today, edits: editsOf.get(p.uuid) ?? [] })
    const listed = marks.some(x => x.d.source === 'excel' || x.edit?.source === 'sheet')
    for (const { d, auto, edit: e, mark } of marks) {
      // Số ngày nghỉ counts days away, never "days with nothing": an approved leave or company day off, or a day HR left blank
      const away = !mark && d.weekday !== 0 && d.date <= today && !!((d.leave && !d.leave.pending) || d.company || (listed && hr.from && d.date < today && d.date >= hr.from && d.date <= hr.to!))
      if (d.off) cellOffs[d.date] = d.off
      const edited = !!(e && e.source !== 'sheet')
      if (edited ? (mark === 'm' || mark === 'mk' || mark === 'm/s') : ((d.late_minutes > 0 || d.hr_late) && (mark === 'm' || mark === 'mk' || mark === 'm/s' || mark === 'tv' || mark === 'tv/2'))) cellLates.add(d.date)
      const says = e && (!e.by_admin || e.source === 'sheet') ? e : null, punched = seesAdmin ? d.punched : undefined
      if (!auto && !e && !d.check_in && !d.check_out && !punched && !away) continue
      // ADR-0164: a company day worth 1.5 or 2 công says so; the screen multiplies the Lễ column by it
      cells[d.date] = { mark, ...(away ? { away } : {}), ...(mark === 'L' && d.holiday_credit && d.holiday_credit !== 1 ? { credit: d.holiday_credit } : {}),
        ...(says ? { ...(says.source === 'sheet' ? {} : { edited: true }), note: says.note } : {}), ...(punched ? { punched } : {}), check_in: d.check_in, check_out: d.check_out }
    }
    offs.set(p.uuid, cellOffs)
    lates.set(p.uuid, cellLates)
    const mine = typed.filter(x => x.employee_id === p.uuid)
    // totals that count but are shown like ERP's own
    const totals_plain = mine.filter(x => x.by_admin).map(x => x.field)
    const totals_edit = mine.length ? Object.fromEntries(mine.map(x => [x.field, Number(x.value)])) : undefined
    return { id: p.uuid, code: p.code, name: p.name || p.code, title: p.title, team: p.team ?? '', block: p.block, market: p.market, status: (probation ? 'probation' : 'official') as 'probation' | 'official', joined_on: p.joined_on, cells, ...(totals_edit ? { totals_edit } : {}), ...(totals_plain.length ? { totals_plain } : {}) }
  })
  const [y, m] = month.split('-').map(Number)
  return {
    cutoff: md.to < today ? md.to : today,
    standard: md.scheduledFor(),
    holSet: md.holSet,
    days: Array.from({ length: md.last }, (_, i) => { const date = `${month}-${String(i + 1).padStart(2, '0')}`; return { date, weekday: new Date(Date.UTC(y, m - 1, i + 1)).getUTCDay(), holiday: md.hols.find(h => h.date === date)?.name ?? null } }),
    rows,
    offs,
    lates,
  }
}

async function sheet(ctx: Ctx) {
  const me = await actor(ctx), now = vnParts(new Date()), cfg = await office()
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(ctx.query.month ?? '')) ? String(ctx.query.month) : now.date.slice(0, 7)
  const all = isReviewer(ctx, me), led = all ? [] : await ledTeams(me)
  const scope: 'all' | 'team' | 'self' = all ? 'all' : led.length ? 'team' : 'self'
  const people = (await db().query<SheetPersonIn>(
    `SELECT e.uuid, e.employee_code AS code, e.display_name AS name, ${title_sql()} AS title, t.name AS team, COALESCE(e.org_block, '') AS block, e.market,
       e.employment_status AS status, to_char(e.joined_on, 'YYYY-MM-DD') AS joined_on
     FROM people_domain_employee e LEFT JOIN people_domain_team t ON t.uuid = e.team_id
     WHERE ${ACTIVE()} AND e.rank <> 'ceo' AND ($3::boolean OR e.uuid = $2 OR ($4::boolean AND e.team_id = ANY($1)))
     ORDER BY e.employee_code`, [led, me.uuid, scope === 'all', scope === 'team'])).rows
    // user 17/12/2026: from "Chấm từ mã" (MRE003) up, by ERP code like the other tabs; not grouped by Team
    .filter(p => codeRequired(p.code, cfg.required_from_code))
    .sort((x, y) => cmpCode(x.code, y.code))
  const { cutoff, standard, days, rows } = await sheetRows(people, month, now.date, !!(ctx.user as any).is_superuser)
  return {
    month, today: now.date, cutoff, standard, days, rows,
    teams: [...new Set(rows.map(r => r.team).filter(Boolean))], blocks: [...new Set(rows.map(r => r.block).filter(Boolean))],
    scope, can_edit: all, ...((ctx.user as any).is_superuser ? { can_edit_times: true, shift: shiftRule(cfg) } : {}),
  }
}

/** PUT {employee, date, mark, note}: HR / CEO set one day's mark; mark null goes back to what ERP fills in. */
async function sheetCell(ctx: Ctx) {
  const by = await reviewer(ctx), b = ctx.data ?? {}, admin = !!(ctx.user as any).is_superuser
  if (b.times !== undefined) return sheetTime(ctx, by)
  const emp = String(b.employee ?? ''), date = String(b.date ?? ''), note = String(b.note ?? '').trim().slice(0, 300)
  if (!/^[0-9a-f-]{36}$/i.test(emp) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) return msg(400, 'Thiếu nhân sự hoặc ngày.')
  // Security review 18/12/2026: HR never edits their own Bảng công (the CEO may), like approving one's own punches.
  if (emp === by.uuid && by.rank !== 'ceo') return msg(403, 'Không tự sửa bảng công của chính mình. Hãy nhờ CEO.')
  const mark = b.mark === null ? null : String(b.mark ?? '')
  if (mark !== null && !(SHEET_MARKS as readonly string[]).includes(mark)) return msg(400, 'Ký hiệu không hợp lệ.')
  // User 18/12/2026: HCNS writes why they change a day (hover the green dot to read it). Going back to ERP needs none.
  // User 26/12/2026: the Administrator needs no reason (the change is silent, see byAdmin).
  if (!admin && mark !== null && [...note].length < 3) return msg(400, 'Ghi lý do sửa (ít nhất 3 ký tự).')
  const e = (await db().query<{ uuid: string }>(`SELECT e.uuid FROM people_domain_employee e WHERE e.uuid = $1 AND ${ACTIVE()}`, [emp])).rows[0]
  if (!e) return msg(404, 'Không tìm thấy nhân sự đang làm việc.')
  const old = (await db().query<{ mark: string; note: string }>("SELECT mark, note FROM clock_domain_sheetcell WHERE employee_id = $1 AND date = $2", [emp, date])).rows[0] ?? null
  if (mark === null) await db().query('DELETE FROM clock_domain_sheetcell WHERE employee_id = $1 AND date = $2', [emp, date])
  else await db().query(`INSERT INTO clock_domain_sheetcell (employee_id, date, mark, note, by_id, updated_at, source) VALUES ($1,$2,$3,$4,$5,now(),'hr')
    ON CONFLICT (employee_id, date) DO UPDATE SET mark = EXCLUDED.mark, note = EXCLUDED.note, by_id = EXCLUDED.by_id, updated_at = now(), source = 'hr'`, [emp, date, mark, note, by.uuid])
  if (!admin) await audit({ employee: emp, date, action: 'sheet_cell', json: { from: old, to: mark === null ? null : { mark, note } }, reason: note, by })
  return { ok: true }
}

/** PUT {employee, date, times: {in, out} | null, mark, note}: the Administrator only. The times a day should have; the mark
 *  follows them unless one was picked. times null goes back to what the clock recorded, and to the mark the day had. */
async function sheetTime(ctx: Ctx, by: Employee) {
  const b = ctx.data ?? {}, emp = String(b.employee ?? ''), date = String(b.date ?? ''), note = String(b.note ?? '').trim().slice(0, 300)
  if (!(ctx.user as any).is_superuser) return msg(403, 'Chỉ Admin sửa được giờ vào/ra.')
  if (!/^[0-9a-f-]{36}$/i.test(emp) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) return msg(400, 'Thiếu nhân sự hoặc ngày.')
  if (emp === by.uuid && by.rank !== 'ceo') return msg(403, 'Không tự sửa bảng công của chính mình. Hãy nhờ CEO.')
  if (date > vnParts(new Date()).date) return msg(400, 'Chưa sửa giờ cho ngày chưa tới.')
  const mark = b.mark === null || b.mark === undefined ? null : String(b.mark), t = b.times
  if (mark !== null && !(SHEET_MARKS as readonly string[]).includes(mark)) return msg(400, 'Ký hiệu không hợp lệ.')
  const side = (v: unknown) => (v === null || v === undefined || v === '' ? null : String(v))
  const tin = t === null ? null : side(t?.in), tout = t === null ? null : side(t?.out)
  if (t !== null) {
    if (typeof t !== 'object' || [tin, tout].some(x => x !== null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(x))) return msg(400, 'Giờ chưa đúng, ví dụ 08:00.')
    if (tin && tout && tin >= tout) return msg(400, 'Giờ ra phải sau giờ vào.')
    // User 26/12/2026: the Administrator needs no reason (the change is silent, see byAdmin).
  }
  return atomic(async () => {
    const e = (await db().query<{ uuid: string }>(`SELECT e.uuid FROM people_domain_employee e WHERE e.uuid = $1 AND ${ACTIVE()} FOR UPDATE`, [emp])).rows[0]
    if (!e) return msg(404, 'Không tìm thấy nhân sự đang làm việc.')
    const old = (await db().query<{ time_in: string | null; time_out: string | null; prev: any }>('SELECT time_in, time_out, prev FROM clock_domain_sheettime WHERE employee_id = $1 AND date = $2', [emp, date])).rows[0]
    const cell = (await db().query<{ mark: string; note: string; source: string; by_id: string | null }>('SELECT mark, note, source, by_id FROM clock_domain_sheetcell WHERE employee_id = $1 AND date = $2', [emp, date])).rows[0] ?? null
    const punches: (string | null)[] = (await db().query<{ data: any }>('SELECT data FROM leave_domain_attendancerecord WHERE employee_id = $1 AND date = $2', [emp, date])).rows[0]?.data?.punches ?? []
    const machine = { in: (punches.filter((p, i) => i % 2 === 0 && p).sort()[0] ?? null)?.slice(0, 5) ?? null, out: (punches.filter((p, i) => i % 2 === 1 && p).sort().at(-1) ?? null)?.slice(0, 5) ?? null }
    const from = old ? { in: old.time_in, out: old.time_out } : machine
    if (t === null && !old) return { ok: true }
    const put = (m: { mark: string; note: string; source: string; by_id: string | null }) => db().query(
      `INSERT INTO clock_domain_sheetcell (employee_id, date, mark, note, by_id, updated_at, source) VALUES ($1,$2,$3,$4,$5,now(),$6)
       ON CONFLICT (employee_id, date) DO UPDATE SET mark = EXCLUDED.mark, note = EXCLUDED.note, by_id = EXCLUDED.by_id, updated_at = now(), source = EXCLUDED.source`, [emp, date, m.mark, m.note, m.by_id, m.source])
    await db().query('DELETE FROM clock_domain_sheetcell WHERE employee_id = $1 AND date = $2', [emp, date])
    if (t === null) {
      await db().query('DELETE FROM clock_domain_sheettime WHERE employee_id = $1 AND date = $2', [emp, date])
      if (old!.prev) await put(old!.prev)
    } else {
      await db().query(`INSERT INTO clock_domain_sheettime (employee_id, date, time_in, time_out, note, prev, by_id, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,now())
        ON CONFLICT (employee_id, date) DO UPDATE SET time_in = EXCLUDED.time_in, time_out = EXCLUDED.time_out, note = EXCLUDED.note, by_id = EXCLUDED.by_id, updated_at = now()`,
        [emp, date, tin, tout, note, cell ? JSON.stringify(cell) : null, by.uuid])
      if (mark !== null) await put({ mark, note, source: 'hr', by_id: by.uuid })
    }
    // User 26/12/2026: no clock_domain_audit line for the Administrator's time change (silent, see byAdmin).
    return { ok: true }
  })
}

/** The total columns of Bảng công HR may type over (the screen's SUM columns, Tổng excluded: it adds the others). */
export const SHEET_TOTALS = ['official', 'probation', 't3', 'leave', 'holiday', 'late', 'early', 'np', 'off', 'off_np'] as const
/** PUT {employee, month, field, value, auto}: HR / CEO / admin type one total of one person's month; value null goes back
 *  to what ERP counts. `auto` is what the screen counted (kept in Nhật ký only). */
async function sheetTotal(ctx: Ctx) {
  const by = await reviewer(ctx), b = ctx.data ?? {}, admin = !!(ctx.user as any).is_superuser
  const emp = String(b.employee ?? ''), month = String(b.month ?? ''), field = String(b.field ?? '')
  if (!/^[0-9a-f-]{36}$/i.test(emp) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return msg(400, 'Thiếu nhân sự hoặc tháng.')
  if (!(SHEET_TOTALS as readonly string[]).includes(field)) return msg(400, 'Cột không sửa được.')
  if (emp === by.uuid && by.rank !== 'ceo') return msg(403, 'Không tự sửa bảng công của chính mình. Hãy nhờ CEO.')
  const value = b.value === null ? null : Number(String(b.value ?? '').replace(',', '.'))
  if (value !== null && (!Number.isFinite(value) || value < 0 || value > 31 || Math.round(value * 2) !== value * 2)) return msg(400, 'Nhập số từ 0 đến 31 (bước 0,5).')
  const auto = Number.isFinite(Number(b.auto)) && b.auto !== null && b.auto !== '' ? Number(b.auto) : null
  const e = (await db().query<{ uuid: string }>(`SELECT e.uuid FROM people_domain_employee e WHERE e.uuid = $1 AND ${ACTIVE()}`, [emp])).rows[0]
  if (!e) return msg(404, 'Không tìm thấy nhân sự đang làm việc.')
  const first = `${month}-01`
  const old = (await db().query<{ value: string }>('SELECT value FROM clock_domain_sheettotal WHERE employee_id = $1 AND month = $2 AND field = $3', [emp, first, field])).rows[0]
  const from = old ? Number(old.value) : null
  if (value === null) await db().query('DELETE FROM clock_domain_sheettotal WHERE employee_id = $1 AND month = $2 AND field = $3', [emp, first, field])
  else await db().query(`INSERT INTO clock_domain_sheettotal (employee_id, month, field, value, by_id, updated_at) VALUES ($1,$2,$3,$4,$5,now())
    ON CONFLICT (employee_id, month, field) DO UPDATE SET value = EXCLUDED.value, by_id = EXCLUDED.by_id, updated_at = now()`, [emp, first, field, value, by.uuid])
  if (!admin && from !== value) await audit({ employee: emp, date: first, action: 'sheet_total', json: { field, from, to: value, auto }, by })
  return { ok: true }
}

/** GET ?month=: "Nhật ký" of Bảng công: day marks and totals HR / CEO / admin changed in that month, newest first. */
async function sheetLog(ctx: Ctx) {
  await reviewer(ctx)
  const now = vnParts(new Date())
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(ctx.query.month ?? '')) ? String(ctx.query.month) : now.date.slice(0, 7)
  const [y, m] = month.split('-').map(Number), to = `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`
  const rows = (await db().query<{ id: string; date: string; action: string; new_json: any; reason: string; by_name: string; at: string; name: string | null; code: string | null }>(
    `SELECT a.id, to_char(a.date, 'YYYY-MM-DD') AS date, a.action, a.new_json, a.reason, a.by_name,
       to_char(a.at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD HH24:MI') AS at, e.display_name AS name, e.employee_code AS code
     FROM clock_domain_audit a LEFT JOIN people_domain_employee e ON e.uuid = a.employee_id
     WHERE a.action IN ('sheet_cell', 'sheet_total', 'sheet_time') AND a.date BETWEEN $1 AND $2 AND ($3::boolean OR NOT ${byAdmin('a.by_id')}) ORDER BY a.id DESC LIMIT 500`, [`${month}-01`, to, !!(ctx.user as any).is_superuser])).rows
  return rows.map(r => {
    const j = typeof r.new_json === 'string' ? JSON.parse(r.new_json) : r.new_json ?? {}
    const base = { id: Number(r.id), at: r.at, by: r.by_name, person: r.name || r.code || '', code: r.code ?? '', note: r.reason ?? '' }
    const span = (t: any) => `${t?.in ?? 'thiếu'} – ${t?.out ?? 'thiếu'}`
    if (r.action === 'sheet_time') return { ...base, kind: 'time', date: r.date, from: span(j.from), to: j.to ? span(j.to) : null }
    return r.action === 'sheet_total'
      ? { ...base, kind: 'total', field: j.field ?? null, from: j.from ?? null, to: j.to ?? null, auto: j.auto ?? null }
      : { ...base, kind: 'cell', date: r.date, from: j.from?.mark ?? null, to: j.to?.mark ?? null }
  })
}

/** Selfies older than 90 days are dropped (run when HR opens the log; cheap: only old rows). */
export async function purgeOldPhotos() {
  await db().query(`UPDATE clock_domain_event SET photo = NULL WHERE photo IS NOT NULL AND local_date < (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - $1::int`, [PHOTO_RETENTION_DAYS])
}

// ---------------------------------------------------------------- Giải trình quên chấm công
const FIX_KINDS = ['in', 'out', 'both'] as const
const FIX_DAYS = 45
const FIX_COLS = `f.id, f.employee_id, to_char(f.date, 'YYYY-MM-DD') AS date, f.kind, f.time_in, f.time_out, f.reason, f.status, f.decided_by_name AS decided_by, f.note,
  to_char(f.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'DD/MM HH24:MI') AS created_at, to_char(f.decided_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'DD/MM HH24:MI') AS decided_at,
  e.display_name AS full_name, e.employee_code`
const shapeFix = (r: any) => ({ ...r, id: Number(r.id) })
const hhmm = (v: unknown) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v ?? '')) ? String(v) : null

/** GET ?status=pending|done (HCNS / CEO / admin): the explanations to read, oldest pending first. */
async function fixList(ctx: Ctx) {
  await reviewer(ctx)
  const pending = ctx.query.status !== 'done'
  return (await db().query<any>(
    `SELECT ${FIX_COLS} FROM clock_domain_fix f JOIN people_domain_employee e ON e.uuid = f.employee_id
     WHERE ${pending ? "f.status = 'pending'" : "f.status <> 'pending'"} ORDER BY ${pending ? 'f.id ASC' : 'f.decided_at DESC NULLS LAST, f.id DESC'} LIMIT 200`)).rows.map(shapeFix)
}
/** GET mine/?date=: my latest explanation of one day (null when none). */
async function fixMine(ctx: Ctx) {
  const e = await actor(ctx), date = String(ctx.query.date ?? '')
  if (!e || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  const r = (await db().query<any>(`SELECT ${FIX_COLS} FROM clock_domain_fix f JOIN people_domain_employee e ON e.uuid = f.employee_id
    WHERE f.employee_id = $1 AND f.date = $2 ORDER BY f.id DESC LIMIT 1`, [e.uuid, date])).rows[0]
  return r ? shapeFix(r) : null
}
/** POST {date, kind, time_in, time_out, reason}: a person explains one past day to HCNS. */
async function fixSend(ctx: Ctx) {
  const e = await actor(ctx), b = ctx.data ?? {}
  if (!e) return msg(403, 'Tài khoản chưa gắn với nhân sự.')
  if (!['probation', 'official'].includes(String(e.employment_status))) return msg(403, 'Chỉ nhân sự đang làm việc mới gửi được.')
  const date = String(b.date ?? ''), kind = String(b.kind ?? ''), today = vnParts(new Date()).date
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) return msg(400, 'Chỉ giải trình cho ngày đã qua hoặc hôm nay.')
  if (Date.parse(today) - Date.parse(date) > FIX_DAYS * 86400000) return msg(400, `Chỉ giải trình trong ${FIX_DAYS} ngày gần nhất.`)
  if (!(FIX_KINDS as readonly string[]).includes(kind)) return msg(400, 'Chọn quên chấm vào, ra hoặc cả hai.')
  const tin = kind === 'out' ? null : hhmm(b.time_in), tout = kind === 'in' ? null : hhmm(b.time_out)
  if (kind !== 'out' && !tin) return msg(400, 'Nhập giờ vào (HH:MM).')
  if (kind !== 'in' && !tout) return msg(400, 'Nhập giờ ra (HH:MM).')
  if (tin && tout && tin >= tout) return msg(400, 'Giờ ra phải sau giờ vào.')
  const reason = String(b.reason ?? '').trim()
  if (reason.length < 10) return msg(400, 'Nhập lý do (ít nhất 10 ký tự).')
  const last = (await db().query<{ status: string }>('SELECT status FROM clock_domain_fix WHERE employee_id = $1 AND date = $2 ORDER BY id DESC LIMIT 1', [e.uuid, date])).rows[0]
  if (last && last.status !== 'rejected') return msg(409, last.status === 'pending' ? 'Ngày này đã có giải trình đang chờ HCNS.' : 'Ngày này đã được HCNS duyệt.')
  const rec = (await db().query<{ sha256: string }>(`SELECT b.sha256 FROM leave_domain_attendancerecord r JOIN leave_domain_attendanceimport b ON b.uuid = r.batch_id
    WHERE r.employee_id = $1 AND r.date = $2`, [e.uuid, date])).rows[0]
  if (rec && !rec.sha256.startsWith(PHONE_BATCH)) return msg(409, 'Ngày này lấy từ file chấm công của HR, hãy nhờ HCNS sửa trực tiếp ở Bảng công.')
  const row = (await db().query<{ id: string }>('INSERT INTO clock_domain_fix (employee_id, date, kind, time_in, time_out, reason) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [e.uuid, date, kind, tin, tout, reason.slice(0, 500)])).rows[0]
  await audit({ employee: e.uuid, date, action: 'fix_send', json: { kind, time_in: tin, time_out: tout }, reason, by: e })
  await notifyReviewers('Giải trình quên chấm công', `${e.display_name || e.employee_code} xin bổ sung công ngày ${date.split('-').reverse().slice(0, 2).join('/')}.`, e.uuid)
  return (await db().query<any>(`SELECT ${FIX_COLS} FROM clock_domain_fix f JOIN people_domain_employee e ON e.uuid = f.employee_id WHERE f.id = $1`, [row.id])).rows.map(shapeFix)[0]
}
/** PUT {decision: approve|reject, note}: approve writes the time into the day (month attendance); reject needs a reason. */
async function fixDecide(ctx: Ctx) {
  const me = await reviewer(ctx), b = ctx.data ?? {}
  const f = (await db().query<{ id: string; employee_id: string; date: string; status: string }>(
    "SELECT id, employee_id, to_char(date, 'YYYY-MM-DD') AS date, status FROM clock_domain_fix WHERE id = $1", [ctx.params.id])).rows[0]
  if (!f) return msg(404, 'Không tìm thấy giải trình.')
  if (f.status !== 'pending') return msg(409, 'Giải trình này đã được xử lý.')
  const decision = String(b.decision ?? ''), note = String(b.note ?? '').trim().slice(0, 300)
  if (!['approve', 'reject'].includes(decision)) return msg(400, 'Quyết định không hợp lệ.')
  if (decision === 'reject' && !note) return msg(400, 'Nhập lý do khi từ chối.')
  if (f.employee_id === me.uuid && me.rank !== 'ceo') return msg(403, 'Không tự duyệt giải trình của mình. Hãy nhờ CEO duyệt.')
  await db().query("UPDATE clock_domain_fix SET status = $2, decided_by_id = $3, decided_by_name = $4, decided_at = now(), note = $5 WHERE id = $1",
    [f.id, decision === 'approve' ? 'approved' : 'rejected', me.uuid, me.display_name || me.employee_code, note || null])
  if (decision === 'approve') await recomputeDay(f.employee_id, f.date, (ctx.user as any).id ?? null)
  await audit({ employee: f.employee_id, date: f.date, action: decision === 'approve' ? 'fix_approve' : 'fix_reject', json: { id: Number(f.id) }, reason: note, by: me })
  try { await notify_many({ recipients: [{ uuid: f.employee_id }], kind: 'attendance', title: decision === 'approve' ? 'HCNS đã duyệt giải trình' : 'HCNS từ chối giải trình', body: `Ngày ${f.date.split('-').reverse().slice(0, 2).join('/')}${note ? `: ${note}` : ''}`, target_type: 'attendance_clock' }) } catch { /* never blocks */ }
  return (await db().query<any>(`SELECT ${FIX_COLS} FROM clock_domain_fix f JOIN people_domain_employee e ON e.uuid = f.employee_id WHERE f.id = $1`, [f.id])).rows.map(shapeFix)[0]
}

// ---------------------------------------------------------------- routes
export const views: [string, ViewDef][] = [
  ['status/', defineView({ get: status })],
  ['device/register/', defineView({ post: registerDevice })],
  ['device/passkey/options/', defineView({ get: passkeyOptions })],
  ['device/passkey/verify/', defineView({ post: passkeyVerify })],
  ['device/rekey/', defineView({ post: deviceRekey })],
  ['device/help/', defineView({ post: deviceHelp })],
  ['consent/', defineView({ post: consent })],
  ['challenge/', defineView({ get: challenge })],
  ['punch/', defineView({ post: punch })],
  ['my-month/', defineView({ get: myMonth })],
  ['sheet/', defineView({ get: sheet })],
  ['sheet/cell/', defineView({ put: sheetCell })],
  ['sheet/total/', defineView({ put: sheetTotal })],
  ['sheet/log/', defineView({ get: sheetLog })],
  ['fix/', defineView({ get: fixList, post: fixSend })],
  ['fix/mine/', defineView({ get: fixMine })],
  ['fix/<int:id>/', defineView({ put: fixDecide })],
  ['wifi/add-current/', defineView({ post: wifiAddCurrent })],
  ['networks/', defineView({ get: networksList, post: networkAdd })],
  ['networks/<int:id>/', defineView({ put: networkEdit, delete: networkDelete })],
  ['config/', defineView({ get: configGet, put: configPut })],
  ['devices/', defineView({ get: devicesList })],
  ['devices/<int:id>/', defineView({ put: deviceDecide, delete: deviceRemove })],
  ['devices/<int:id>/photo/', defineView({ get: devicePhoto })],
  ['today/', defineView({ get: today })],
  ['team-today/', defineView({ get: teamToday })],
  ['people/', defineView({ get: peopleList })],
  ['people/<uuid:id>/mode/', defineView({ put: peopleMode })],
  ['people/<uuid:id>/reset-devices/', defineView({ put: peopleReset })],
  ['people/<uuid:id>/wifi-only/', defineView({ put: peopleWifiOnly })],
  ['review/', defineView({ get: reviewList })],
  ['review/<int:id>/', defineView({ put: reviewDecide })],
  ['photo/<int:id>/', defineView({ get: photo })],
  ['audit/', defineView({ get: auditList })],
  ['verify-chain/', defineView({ get: verifyChain })],
]
