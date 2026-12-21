// Who is using the tool: the ERP account, checked by ERP itself. The password goes straight to ERP's login API and is
// never kept or written anywhere. ERP's CRM context answers with the role and the Teams that person may see.
import { type CrmConfig, signContext } from '../../../packages/crm/src/platform/identity.js'
import type { Scope, Team } from './tool.js'

/** manages: the Teams whose POS this person may connect. contacts: may see customers (ERP decides, as for CRM). */
export interface Person { uuid: string; name: string; teams: Team[]; scope: Scope; manages: Set<string>; contacts: boolean }
export class Refused extends Error { constructor(readonly status: 401 | 403 | 503, message: string) { super(message) } }
export interface Erp { login(username: string, password: string): Promise<string>; person(cookies: string): Promise<Person>; logout(cookies: string): Promise<void> }

const down = () => new Refused(503, 'ERP chưa trả lời. Thử lại sau.')
const name_of = (cookie: string) => cookie.slice(0, cookie.indexOf('='))

/** signing: CRM's bridge key file, which ERP requires in production (the same check CRM goes through). */
export function erp_at(url: string, origin = url, signing?: string): Erp {
  const from = { Origin: origin, Referer: origin + '/' }
  const call = async (path: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
    try {
      const r = await fetch(new URL(path, url), { ...init, headers: { Accept: 'application/json', ...from, ...init.headers }, redirect: 'manual', signal: AbortSignal.timeout(8000) })
      const text = await r.text()
      let body: any
      try { body = JSON.parse(text) } catch { body = null }
      return { status: r.status, body, cookies: r.headers.getSetCookie().map(c => c.split(';')[0]) }
    } catch { throw down() }
  }
  const post = async (path: string, cookies: string[], body: unknown) => {
    const session = await call('/api/v1/auth/session/', { headers: { Cookie: cookies.join('; ') } })
    if (session.status !== 200 || typeof session.body?.csrf_token !== 'string') throw down()
    const jar = new Map([...cookies, ...session.cookies].map(c => [name_of(c), c]))
    const r = await call(path, { method: 'POST', headers: { Cookie: [...jar.values()].join('; '), 'X-CSRFToken': session.body.csrf_token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    for (const c of r.cookies) jar.set(name_of(c), c)
    return { ...r, jar: [...jar.values()].join('; ') }
  }
  return {
    async login(username, password) {
      const r = await post('/api/v1/auth/login/', [], { username, password })
      if (r.status === 400 || r.status === 401) throw new Refused(401, 'Tài khoản hoặc mật khẩu không đúng.')
      if (r.status === 429) throw new Refused(403, 'Thử sai quá nhiều lần. Chờ 5 phút.')
      if (r.status !== 200) throw down()
      if (r.body?.must_change_password) throw new Refused(403, 'Bạn cần đổi mật khẩu trên ERP trước.')
      return r.jar
    },
    async person(cookies) {
      const path = '/api/v1/integrations/crm/context/', headers: Record<string, string> = { Cookie: cookies, ...from }
      if (signing) headers['X-MRERP-Service'] = signContext({ bridgeSigningConfigPath: signing } as CrmConfig, headers, 'GET', new URL(path, url).href)
      const { status, body } = await call(path, { headers })
      if (status === 401 || (status === 403 && ['not_authenticated', 'authentication_failed'].includes(body?.code))) throw new Refused(401, 'Phiên đăng nhập đã hết. Đăng nhập lại.')
      if (status === 403) throw new Refused(403, 'Tài khoản này chưa được xem tồn kho. Liên hệ CEO.')
      const is_team = (t: any) => typeof t?.uuid === 'string' && typeof t?.name === 'string'
      if (status !== 200 || !body?.employee_uuid || !Array.isArray(body.teams) || !body.teams.every(is_team)) throw down()
      const teams: Team[] = body.teams.map((t: any) => ({ uuid: t.uuid, name: t.name })), ceo = body.role === 'ceo'
      const manages = ceo ? teams : body.role === 'leader' ? teams.filter(t => (body.write_teams ?? []).some((w: any) => w?.uuid === t.uuid)) : []
      return { uuid: body.employee_uuid, name: String(body.display_name ?? ''), teams, scope: ceo ? null : new Set(teams.map(t => t.uuid)), manages: new Set(manages.map(t => t.uuid)), contacts: body.can_read_contacts === true }
    },
    async logout(cookies) { try { await post('/api/v1/auth/logout/', cookies.split('; '), {}) } catch { /* the tool's own session is already gone */ } },
  }
}
