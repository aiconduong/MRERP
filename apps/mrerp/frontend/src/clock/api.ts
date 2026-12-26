import { request } from '../api'

// ADR-0154: Chấm công + Duyệt chấm công (copy of work.mrecom.vn), prefix /api/v1/attendance-clock/.
const B = '/api/v1/attendance-clock'
const json = (method: string, body?: unknown): RequestInit => ({ method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })

export type ClockEvent = { id: number; type: 'in' | 'out'; local_date: string; local_time: string; work_mode: string; status: 'ok' | 'review' | 'approved' | 'rejected'; flags: string[]; has_photo: boolean; review_note: string | null }
export type ClockStatus = {
  employee: { id: string; name: string; code: string; work_mode: 'office' | 'remote'; remote_half?: 'am' | 'pm' | null }; today: string; now_local: string; events: ClockEvent[]
  consent: { given: boolean; version: string; text: string }
  device: {
    status: string; label: string | null; method: 'ios' | 'android' | 'other' | null; registered_at: string | null; passkey_at: string | null
    has_passkey: boolean; reason: string | null; employee_has_approved: boolean; current_label: string | null
    owner?: { code: string; name: string } | null
    /** This person has an approved phone with a key, so this browser may prove it is that phone without HR (ADR-0154). */
    can_recover?: boolean
  }
  wifi: { required: boolean; configured: boolean; ok: boolean; verified: boolean; ip: string | null; can_setup: boolean; /** The phone hides its address (iCloud Private Relay, 1.1.1.1, VPN), so the office wifi cannot be recognised. */ hidden?: boolean }
  next: 'in' | 'out'; checked_in: boolean; last_out: string | null; flag_text: Record<string, string>; quick: boolean; selfie: boolean
  can_review: boolean; can_view_team: boolean
  exception: { wifi_only: true; until: string | null } | null
}
export type TodayDevice = { id: number; label: string; status: string; first_seen: string; reason: string | null; has_passkey: boolean }
export type TodayPerson = {
  id: string; full_name: string; employee_code: string; work_mode: 'office' | 'remote'; remote_half?: 'am' | 'pm' | null; department_name: string | null
  device: TodayDevice | null; pending_device: TodayDevice | null
  events: { id: number; type: 'in' | 'out'; local_time: string; status: string; device_label: string; webauthn: boolean; flags: string[]; work_mode: string }[]
  leave: { leave_type: string; half_day_period: string | null } | null
  day: { check_in: string | null; check_out: string | null; source: 'phone' | 'excel'; manual_lock: boolean } | null
}
export type TodayData = { date: string; today: string; now: string; work_start: string; work_end: string; late_grace?: number; pm_start?: string; am_end?: string; people: TodayPerson[]; can_review: boolean }
export type ReviewItem = ClockEvent & { full_name: string; employee_code: string; employee_id: string; device_label: string; ip: string }
export type ClockPerson = {
  id: string; full_name: string; employee_code: string; work_mode: 'office' | 'remote'; department_name: string | null; devices: number; devices_pending: number; consent: boolean
  wifi_only: boolean; wifi_only_reason: string | null; wifi_only_until: string | null
}
export type MonthDayStatus = 'ok' | 'late' | 'early' | 'late_early' | 'missing_in' | 'missing_out' | 'working' | 'leave' | 'holiday' | 'none' | 'future'
export type MonthDay = {
  date: string; weekday: number; status: MonthDayStatus; check_in: string | null; check_out: string | null; late_minutes: number; early_minutes: number; early_excused?: boolean
  /** ADR-0164: có phép / không phép of the day, the công a company day off gives, a confirmed remote day */
  late_ok?: boolean; early_ok?: boolean; absent_np?: boolean; holiday_credit?: number | null; company?: 'credit' | 'leave' | 'off' | null; remote?: boolean; remote_half?: 'am' | 'pm' | null
  hours: string | null; source: 'phone' | 'excel' | null; off?: 'am' | 'pm' | 'both' | null; leave: { days: number; half_day_period: 'am' | 'pm' | null; pending: boolean } | null; holiday: string | null
  events: { id: number; type: 'in' | 'out'; local_time: string; status: string; review_note: string | null; flags: string[] }[]
}
export type MonthData = {
  month: string; today: string; employee: { id: string; name: string; code: string; employment_status?: string }; days: MonthDay[]
  summary: { late_fine?: number | null; late_fine_next?: number | null; workdays: number; late: number; late_minutes: number; early: number; early_minutes: number; missing: number; leave: number; leave_pending: number; pending: number
    scheduled: number; leave_quota: number; leave_left: number; leave_over: number
    /** ADR-0164: muộn/sớm and nghỉ không phép as Bảng công counts them; paid leave earned and used this year */
    np: number; off_np: number; leave_earned: number; leave_used: number }
}
export type ClockDevice = { id: number; employee_id: string; label: string; status: string; first_seen: string; reason: string | null; has_photo: boolean; has_passkey: boolean; full_name: string; employee_code: string; current_label: string | null; /** another person whose phone looks the same */ twin?: string | null; last_seen?: string | null; passkey_at?: string | null; last_ip?: string | null; punches?: number }
export type ClockConfig = { ip_prefixes: string; your_ip: string; quick_mode: boolean; selfie_required: boolean; required_from_code: string; work_start: string; work_end: string; late_grace: number; pm_start?: string; am_end?: string }
export type ClockNetwork = { id: number; entry: string; label: string; added_at: string; added_by: string; people: number; last_seen: string | null; names?: string[]; hidden?: boolean }
export type SeenNetwork = { entry: string; people: number; hits: number; last_seen: string; names: string[]; allowed: boolean }
export type NetworksData = { your_ip: string; your_entry: string; your_ok: boolean; days: number; can_hide?: boolean; networks: ClockNetwork[]; seen: SeenNetwork[] }
export type AuditRow = { id: number; action: string; reason: string; by_name: string; at: string; date: string | null; full_name: string | null; new_json?: { until?: string | null } | null }

export const clockApi = {
  status: (deviceId: string) => request<ClockStatus>(`${B}/status/?device_id=${encodeURIComponent(deviceId)}`),
  consent: () => request<unknown>(`${B}/consent/`, json('POST', {})),
  register: (body: Record<string, unknown>) => request<{ status: string; has_passkey: boolean }>(`${B}/device/register/`, json('POST', body)),
  passkeyOptions: (deviceId: string) => request<any>(`${B}/device/passkey/options/?device_id=${encodeURIComponent(deviceId)}`),
  passkeyVerify: (body: Record<string, unknown>) => request<unknown>(`${B}/device/passkey/verify/`, json('POST', body)),
  challenge: (forRekey = false) => request<{ nonce: string; expires_in: number; webauthn: any }>(`${B}/challenge/${forRekey ? '?for=rekey' : ''}`),
  rekey: (body: { action: 'rekey' | 'recover'; nonce: string; assertion: unknown; device_id?: string }) => request<{ ok: boolean; action: string }>(`${B}/device/rekey/`, json('POST', body)),
  deviceHelp: (reason: string) => request<{ ok: boolean }>(`${B}/device/help/`, json('POST', { reason })),
  punch: (body: Record<string, unknown>) => request<{ event: ClockEvent; flag_text: Record<string, string> }>(`${B}/punch/`, json('POST', body)),
  wifiAddCurrent: () => request<{ ok: boolean; entry: string; ip: string }>(`${B}/wifi/add-current/`, json('POST', {})),
  today: (date: string) => request<TodayData>(`${B}/today/?date=${date}`),
  review: (params: Record<string, string>) => request<{ items: ReviewItem[]; flag_text: Record<string, string> }>(`${B}/review/?${new URLSearchParams(params)}`),
  decide: (id: number, decision: 'approve' | 'reject', note = '') => request<unknown>(`${B}/review/${id}/`, json('PUT', { decision, note })),
  people: () => request<ClockPerson[]>(`${B}/people/`),
  setMode: (id: string, work_mode: string) => request<unknown>(`${B}/people/${id}/mode/`, json('PUT', { work_mode })),
  setWifiOnly: (id: string, body: { on: boolean; reason?: string; until?: string }) => request<{ ok: boolean; until: string | null }>(`${B}/people/${id}/wifi-only/`, json('PUT', body)),
  month: (month: string, employeeId?: string) => request<MonthData>(`${B}/my-month/?month=${month}${employeeId ? `&employee=${employeeId}` : ''}`),
  resetDevices: (id: string) => request<unknown>(`${B}/people/${id}/reset-devices/`, json('PUT', { reason: 'HR đặt lại thiết bị' })),
  devices: (q: string | { status?: string; employee_id?: string } = {}) => { const o = typeof q === 'string' ? { status: q } : q; const s = new URLSearchParams(Object.entries(o).filter(([, v]) => v) as [string, string][]).toString(); return request<ClockDevice[]>(`${B}/devices/${s ? `?${s}` : ''}`) },
  removeDevice: (id: number) => request<unknown>(`${B}/devices/${id}/`, json('DELETE')),
  decideDevice: (id: number, status: 'approved' | 'blocked') => request<unknown>(`${B}/devices/${id}/`, json('PUT', { status })),
  networks: (days = 7) => request<NetworksData>(`${B}/networks/?days=${days}`),
  addNetwork: (body: { entry?: string; current?: boolean; label?: string; hidden?: boolean }) => request<{ ok: boolean; entry: string; hidden?: boolean }>(`${B}/networks/`, json('POST', body)),
  renameNetwork: (id: number, label: string) => request<unknown>(`${B}/networks/${id}/`, json('PUT', { label })),
  removeNetwork: (id: number) => request<unknown>(`${B}/networks/${id}/`, json('DELETE')),
  config: () => request<ClockConfig>(`${B}/config/`),
  saveConfig: (body: Partial<ClockConfig>) => request<unknown>(`${B}/config/`, json('PUT', body)),
  audit: () => request<AuditRow[]>(`${B}/audit/`),
  verifyChain: () => request<{ ok: boolean; events: number; first_broken_event: number | null }>(`${B}/verify-chain/`),
  photoUrl: (id: number) => `${B}/photo/${id}/`,
  devicePhotoUrl: (id: number) => `${B}/devices/${id}/photo/`,
}

// ---------------------------------------------------------------- device id, soft fingerprint, WebAuthn (as work.mrecom)
export const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent)
export const isMobile = () => /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
/** The page is open inside another app (Zalo, Messenger...) instead of Safari/Chrome or the home-screen icon: no key can be made there. */
export const inAppBrowser = () => {
  const ua = navigator.userAgent
  if (/Zalo|FBAN|FBAV|FB_IAB|Instagram|Line\//i.test(ua)) return true
  return isIos() ? !(navigator as any).standalone && !/Safari\//.test(ua) : /Android.*; wv\)/.test(ua)
}
/** Phone model for the device name (Android Chrome gives it, e.g. "SM-A125F"; iPhone does not). Read once. */
let model: string | undefined
export async function phoneModel(): Promise<string | undefined> {
  if (model !== undefined) return model || undefined
  try { model = String((await (navigator as any).userAgentData?.getHighEntropyValues?.(['model']))?.model ?? '') } catch { model = '' }
  return model || undefined
}
/** How the phone unlocks its key, in words. */
export const methodText = (m: string | null) => (m === 'ios' ? 'Face ID / Touch ID / mật mã' : m === 'android' ? 'Vân tay / mã hình / PIN' : 'Khoá màn hình')
/** false = the browser says it cannot use a screen lock. Not proof that the phone has none: a phone with Face ID on got it too (22/12/2026). */
export async function hasScreenLock(): Promise<boolean> {
  try { return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable() } catch { return true }
}
export function deviceId(): string {
  try {
    let id = localStorage.getItem('att_device_id')
    if (!id) { id = crypto.randomUUID(); localStorage.setItem('att_device_id', id) }
    return id
  } catch { return 'nostore-' + Math.random().toString(16).slice(2, 18) }
}
export function softFingerprint() {
  let gpu = ''
  try {
    const gl = document.createElement('canvas').getContext('webgl'); const ext = gl && gl.getExtension('WEBGL_debug_renderer_info')
    gpu = ext && gl ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : ''
  } catch { /* ignore */ }
  const w = window.screen?.width || 0, h = window.screen?.height || 0
  return { sw: Math.max(w, h), sh: Math.min(w, h), dpr: window.devicePixelRatio || 1, tz: Intl.DateTimeFormat().resolvedOptions().timeZone || '', hc: navigator.hardwareConcurrency || 0, gpu, plat: navigator.platform || '', tp: navigator.maxTouchPoints || 0 }
}
const b64uToBuf = (s: string) => { const t = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4); const bin = atob(t); const a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return a.buffer }
const bufToB64u = (buf: ArrayBuffer) => { let s = ''; new Uint8Array(buf).forEach(b => { s += String.fromCharCode(b) }); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') }
export async function createPasskey(opts: any) {
  const cred = await navigator.credentials.create({ publicKey: { ...opts, challenge: b64uToBuf(opts.challenge), user: { ...opts.user, id: b64uToBuf(opts.user.id) }, excludeCredentials: (opts.excludeCredentials || []).map((c: any) => ({ ...c, id: b64uToBuf(c.id) })) } }) as PublicKeyCredential
  const r = cred.response as AuthenticatorAttestationResponse
  return { id: cred.id, rawId: bufToB64u(cred.rawId), type: cred.type, response: { clientDataJSON: bufToB64u(r.clientDataJSON), attestationObject: bufToB64u(r.attestationObject), transports: r.getTransports ? r.getTransports() : [] }, authenticatorAttachment: cred.authenticatorAttachment || 'platform' }
}
export async function getPasskey(opts: any) {
  const cred = await navigator.credentials.get({ publicKey: { ...opts, challenge: b64uToBuf(opts.challenge), allowCredentials: (opts.allowCredentials || []).map((c: any) => ({ ...c, id: b64uToBuf(c.id) })) } }) as PublicKeyCredential
  const r = cred.response as AuthenticatorAssertionResponse
  return { id: cred.id, rawId: bufToB64u(cred.rawId), type: cred.type, response: { clientDataJSON: bufToB64u(r.clientDataJSON), authenticatorData: bufToB64u(r.authenticatorData), signature: bufToB64u(r.signature), userHandle: r.userHandle ? bufToB64u(r.userHandle) : null } }
}
export const waErr = (e: any) => (e?.name === 'NotAllowedError' ? 'Bạn đã huỷ hoặc mở khoá không thành công. Dùng vân tay, Face ID, mã hình hoặc PIN của máy (mở bằng Safari/Chrome, không mở trong Zalo / Messenger)'
  // Chrome on Android says "Not implemented" when Google Play Services is missing or too old to hold a key.
  : e?.name === 'NotSupportedError' ? (isIos() ? 'Máy này chưa dùng được khoá. Mở bằng Safari và cập nhật iOS, rồi thử lại.' : 'Máy này chưa dùng được khoá. Mở bằng Chrome, cập nhật Google Play Services và Chrome, bật khoá màn hình rồi thử lại. Vẫn lỗi thì báo HR.')
  : e?.name === 'InvalidStateError' ? 'Máy này đã có khoá. Muốn tạo lại, nhờ HR "Đặt lại thiết bị".' : `${e?.message || 'Không xác thực được'}${e?.name ? ` (${e.name})` : ''}`)

/** " sáng" / " chiều" after "Remote" for a day that is remote for one half (ADR-0164). */
export const HALF = { all: '', am: ' sáng', pm: ' chiều' } as const
