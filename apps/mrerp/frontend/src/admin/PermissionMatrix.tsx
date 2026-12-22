import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import { AppIcon } from '../components/AppIcon'
import { ConfirmDialog } from '../components/ConfirmDialog'
import type { CatalogRow, Employee, MatrixData, MatrixRole, RoleMember } from '../types'
import { Button, EmptyState, Notice, SearchField, Segmented, Skeleton } from '../ui/kit'
import { cx } from '../ui/tw'
import './matrix.css'

// ADR-0161 (user 16/12/2026: "ma trận phân quyền (tất cả chức danh vị trí + các quyền hạn của hệ thống)", "Sửa được, đổi
// thật", "Cách 1: ô tích"). Rows are the rights of the system, columns the ranks, job titles and extra roles; a person
// has the rights of their rank column plus their job title column plus any extra role. The server checks every click.

export const KIND_LABEL: Record<MatrixRole['kind'], string> = { rank: 'Cấp bậc', title: 'Chức danh', extra: 'Thêm' }
const LOCK_REASON = 'Khóa: CEO luôn giữ quyền này để công ty không bị khóa ngoài.'
type Pending = { role: MatrixRole; row: CatalogRow; on: boolean }
type Undo = { role_key: string; code: string; on: boolean; text: string }

export function PermissionMatrix({ canEdit, ownId }: { canEdit: boolean; ownId: string }) {
  const [data, setData] = useState<MatrixData | null>(null)
  const [error, setError] = useState('')
  const [kind, setKind] = useState<MatrixRole['kind']>('title')
  const [query, setQuery] = useState('')
  const [onlyDiff, setOnlyDiff] = useState(false)
  const [closed, setClosed] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState('')
  const [confirm, setConfirm] = useState<Pending | null>(null)
  const [undo, setUndo] = useState<Undo | null>(null)
  const [drawer, setDrawer] = useState<MatrixRole | null>(null)

  const load = useCallback(async () => {
    try { setData(await api.adminMatrix()); setError('') }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Không tải được ma trận.') }
  }, [])
  useEffect(() => { void load() }, [load])
  useEffect(() => { if (!undo) return; const t = setTimeout(() => setUndo(null), 8000); return () => clearTimeout(t) }, [undo])

  const roles = data?.roles ?? []
  const groups = useMemo(() => [{ kind, roles: roles.filter(r => r.kind === kind) }].filter(g => g.roles.length), [roles, kind])
  const ordered = groups.flatMap(g => g.roles)
  const has = useMemo(() => new Map(roles.map(r => [r.key, new Set(r.cells)])), [roles])
  const locked = useMemo(() => new Set((data?.locked ?? []).map(c => `${c.role_key}|${c.code}`)), [data])
  const rowsByModule = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('vi')
    const shown = (data?.rows ?? []).filter(row => {
      if (q && !`${row.label} ${row.hint} ${row.code} ${row.module}`.toLocaleLowerCase('vi').includes(q)) return false
      if (onlyDiff) { const values = new Set(ordered.map(r => has.get(r.key)?.has(row.code) ?? false)); if (values.size < 2) return false }
      return true
    })
    return (data?.modules ?? []).map(module => ({ module, rows: shown.filter(r => r.module === module) })).filter(m => m.rows.length)
  }, [data, query, onlyDiff, ordered, has])

  async function apply(role_key: string, code: string, on: boolean, label: string, roleLabel: string, isUndo = false) {
    const role = data?.roles.find(r => r.key === role_key)
    if (!role) return
    setBusy(`${role_key}|${code}`); setError('')
    try {
      const result = await api.setMatrixCell({ role_key, code, on, version: role.version })
      setData(d => d && { ...d, roles: d.roles.map(r => r.key !== role_key ? r : { ...r, version: result.version, cells: on ? [...r.cells, code] : r.cells.filter(c => c !== code) }) })
      setUndo(isUndo ? null : { role_key, code, on: !on, text: `Đã ${on ? 'bật' : 'tắt'} “${label}” cho ${roleLabel} · ${result.affected} người` })
    } catch (reason) {
      const status = (reason as { status?: number }).status
      setError(reason instanceof Error ? reason.message : 'Không đổi được.')
      if (status === 409) await load()
    } finally { setBusy('') }
  }

  function click(role: MatrixRole, row: CatalogRow) {
    const on = !(has.get(role.key)?.has(row.code))
    if (on && row.sensitive) { setConfirm({ role, row, on }); return }
    void apply(role.key, row.code, on, row.label, role.label)
  }

  if (!data) return error ? <Notice tone="danger">{error}</Notice> : <Skeleton className="h-96 rounded-card!"/>
  if (!data.adopted) return <Notice tone="info">Ma trận chưa bật. Quyền vẫn theo nhóm cũ cho tới khi chạy lệnh chuyển.</Notice>

  return <div className="grid gap-3">
    <div className="flex flex-wrap items-center gap-2">
      <Segmented label="Nhóm vai trò" value={kind} onChange={setKind} options={[['title', 'Chức danh'], ['rank', 'Cấp bậc'], ['extra', 'Thêm']] as const}/>
      <SearchField wrapperClassName="w-full max-w-[320px]" placeholder="Tìm quyền…" aria-label="Tìm quyền" value={query} onChange={e => setQuery(e.target.value)}/>
      <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-ctl border border-line-2 bg-surface px-3 text-sm text-ink">
        <input type="checkbox" className="accent-primary" checked={onlyDiff} onChange={e => setOnlyDiff(e.target.checked)}/>Chỉ hiện khác nhau
      </label>
      <span className="ml-auto text-xs text-ink-2">{data.rows.length} quyền · {ordered.length} cột{data.hidden_count ? ` · ${data.hidden_count} quyền kỹ thuật ẩn` : ''}</span>
    </div>
    {error && <Notice tone="danger" onClose={() => setError('')}>{error}</Notice>}
    {!canEdit && <Notice tone="info">Bạn chỉ xem được. Đổi quyền cần CEO hoặc Quản trị.</Notice>}
    <div className="pm-box oc-scroll" data-testid="pm-box">
      <table className="pm-table">
        <thead>
          <tr className="pm-group">
            <th className="pm-corner" rowSpan={2} scope="col">Quyền</th>
            {groups.map(g => <th key={g.kind} colSpan={g.roles.length} scope="colgroup" className="pm-gl">{KIND_LABEL[g.kind]}</th>)}
          </tr>
          <tr className="pm-roles">
            {groups.flatMap(g => g.roles.map((r, i) => <th key={r.key} scope="col" title={r.label} className={cx(i === 0 && 'pm-gl')}><span>{r.label}</span></th>))}
          </tr>
        </thead>
        {rowsByModule.length === 0 ? <tbody><tr><td colSpan={ordered.length + 1}><EmptyState title="Không có quyền nào khớp."/></td></tr></tbody>
          : rowsByModule.map(({ module, rows }) => {
            const isClosed = closed.has(module) && !query
            return <tbody key={module}>
              <tr className="pm-module"><th colSpan={ordered.length + 1} scope="rowgroup">
                <button type="button" aria-expanded={!isClosed} onClick={() => setClosed(s => { const n = new Set(s); if (n.has(module)) n.delete(module); else n.add(module); return n })}>
                  <AppIcon name={isClosed ? 'chevronRight' : 'selector'} size={14}/>{module}<small>{rows.length}</small>
                </button>
              </th></tr>
              {!isClosed && rows.map(row => <tr key={row.code}>
                <th scope="row" className="pm-name" title={row.hint}>
                  <span className="pm-label">{row.sensitive && <b className="pm-warn" title="Quyền nhạy cảm" aria-label="Quyền nhạy cảm">⚠</b>}{row.label}</span>
                  {row.also && <small className="pm-also">Kèm theo: {row.also}</small>}
                </th>
                {groups.flatMap(g => g.roles.map((r, i) => {
                  const on = has.get(r.key)?.has(row.code) ?? false
                  const lock = locked.has(`${r.key}|${row.code}`)
                  const key = `${r.key}|${row.code}`
                  return <td key={r.key} className={cx(i === 0 && 'pm-gl')}>
                    <button type="button" role="checkbox" aria-checked={on} aria-label={`${row.label} — ${r.label}`}
                      title={lock ? LOCK_REASON : undefined} disabled={!canEdit || lock || busy === key}
                      className={cx('pm-cell', on && 'is-on', lock && 'is-locked', busy === key && 'is-busy')} onClick={() => click(r, row)}>
                      {lock ? <AppIcon name="lock" size={12}/> : on ? <AppIcon name="check" size={13}/> : null}
                    </button>
                  </td>
                }))}
              </tr>)}
            </tbody>
          })}
        <tfoot><tr>
          <th scope="row" className="pm-name">Số người</th>
          {groups.flatMap(g => g.roles.map((r, i) => <td key={r.key} className={cx(i === 0 && 'pm-gl')}>
            <button type="button" className="pm-count" onClick={() => setDrawer(r)} aria-label={`${r.members} người ở ${r.label} — xem danh sách`}>{r.members}</button>
          </td>))}
        </tr></tfoot>
      </table>
    </div>
    <Elsewhere/>
    {undo && <div className="pm-undo" role="status">
      <span>{undo.text}</span>
      <button type="button" onClick={() => { const u = undo; setUndo(null); const row = data.rows.find(r => r.code === u.code); const role = data.roles.find(r => r.key === u.role_key); void apply(u.role_key, u.code, u.on, row?.label ?? u.code, role?.label ?? u.role_key, true) }}>Hoàn tác</button>
    </div>}
    {confirm && <ConfirmDialog icon="shield" title="Bật quyền nhạy cảm?" confirmLabel="Bật quyền" busyLabel="Đang bật…" busy={busy !== ''}
      message={`Bật “${confirm.row.label}” cho ${confirm.role.label}: ${confirm.role.members} người sẽ có quyền này ngay.${confirm.row.also ? ` Kèm theo: ${confirm.row.also}.` : ''}`}
      onCancel={() => setConfirm(null)}
      onConfirm={async () => { const c = confirm; await apply(c.role.key, c.row.code, c.on, c.row.label, c.role.label); setConfirm(null) }}/>}
    {drawer && <MembersDrawer role={drawer} canEdit={canEdit && drawer.kind !== 'rank'} ownId={ownId} onClose={() => setDrawer(null)} onChanged={load}/>}
  </div>
}

// Rights that no cell above decides.
const ELSEWHERE: [string, string][] = [
  ['MRECRM', 'Bảng Quyền MRECRM ở Tổng quan'], ['Quản lý Task', 'Admin là CEO'], ['Bước duyệt Yêu cầu', 'Cài đặt Yêu cầu'],
  ['Tài khoản ADMIN', 'Luôn có mọi quyền'],
]
function Elsewhere() {
  return <section className="rounded-card border border-line bg-surface" aria-labelledby="pm-else">
    <h3 id="pm-else" className="border-b border-line px-4 py-2.5 text-[13px] font-semibold text-ink">Không nằm trong ma trận</h3>
    <dl className="grid sm:grid-cols-2 lg:grid-cols-4">{ELSEWHERE.map(([k, v]) => <div key={k} className="grid gap-0.5 px-4 py-3"><dt className="text-[13px] font-medium text-ink">{k}</dt><dd className="m-0 text-xs text-ink-2">{v}</dd></div>)}</dl>
  </section>
}

export function MembersDrawer({ role, canEdit, ownId, onClose, onChanged }: { role: MatrixRole; canEdit: boolean; ownId: string; onClose: () => void; onChanged: () => Promise<void> }) {
  const [members, setMembers] = useState<RoleMember[] | null>(null)
  const [search, setSearch] = useState('')
  const [found, setFound] = useState<Employee[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const reload = useCallback(() => api.roleMembers(role.key).then(setMembers).catch(r => setError(r instanceof Error ? r.message : 'Không tải được.')), [role.key])
  useEffect(() => { void reload() }, [reload])
  useEffect(() => { const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }; document.addEventListener('keydown', onKey); return () => document.removeEventListener('keydown', onKey) }, [onClose])
  useEffect(() => {
    if (!canEdit || search.trim().length < 2) { setFound([]); return }
    const t = setTimeout(() => { api.allEmployees(search.trim()).then(rows => setFound(rows.filter(e => ['probation', 'official'].includes(e.employment_status ?? '')).slice(0, 8))).catch(() => setFound([])) }, 250)
    return () => clearTimeout(t)
  }, [search, canEdit])
  async function change(employee_uuid: string, on: boolean) {
    setBusy(employee_uuid); setError('')
    try { await api.setRoleMember(role.key, { employee_uuid, on }); await reload(); await onChanged(); setSearch('') }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Không đổi được.') }
    finally { setBusy('') }
  }
  const ids = new Set((members ?? []).map(m => m.employee_uuid))
  return <div className="tw fixed inset-0 z-[900] flex justify-end bg-ink/30" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
    <aside className="flex h-full w-full max-w-[420px] animate-pop-in flex-col border-l border-line bg-surface shadow-pop" role="dialog" aria-modal="true" aria-labelledby="pm-drawer-title">
      <header className="flex items-start gap-3 border-b border-line p-5">
        <div className="grid flex-1 gap-0.5"><small className="text-xs text-ink-2">{KIND_LABEL[role.kind]}</small><h2 id="pm-drawer-title" className="text-base font-semibold text-ink">{role.label}</h2>
          <p className="text-[13px] text-ink-2">{role.kind === 'rank' ? 'Theo cấp bậc trong hồ sơ. Đổi cấp bậc ở hồ sơ nhân sự.' : role.kind === 'title' ? 'Theo chức danh trong hồ sơ, cộng người kiêm nhiệm.' : 'Chỉ người được thêm vào đây.'}</p></div>
        <Button variant="ghost" square icon="close" aria-label="Đóng" onClick={onClose}/>
      </header>
      {canEdit && <div className="grid gap-2 border-b border-line p-4">
        <SearchField placeholder="Thêm người kiêm nhiệm…" aria-label="Tìm người để thêm" value={search} onChange={e => setSearch(e.target.value)}/>
        {found.length > 0 && <ul className="grid gap-1">{found.map(e => <li key={e.uuid} className="flex items-center gap-2 rounded-ctl px-2 py-1.5 hover:bg-surface-2">
          <span className="grid flex-1 leading-tight"><strong className="text-[13px] font-medium text-ink">{e.display_name}</strong><small className="text-xs text-ink-2">{e.employee_code} · {e.team_name || 'Chưa có Team'}</small></span>
          {ids.has(e.uuid) ? <small className="text-xs text-ink-2">Đã có</small> : e.uuid === ownId ? <small className="text-xs text-ink-2">Không tự thêm</small>
            : <Button size="xs" icon="plus" busy={busy === e.uuid} onClick={() => change(e.uuid, true)}>Thêm</Button>}
        </li>)}</ul>}
      </div>}
      {error && <div className="p-4 pb-0"><Notice tone="danger" onClose={() => setError('')}>{error}</Notice></div>}
      <ul className="grid flex-1 content-start gap-0.5 overflow-auto p-3">
        {members === null ? [0, 1, 2].map(k => <Skeleton key={k} className="h-11"/>) : members.length === 0 ? <EmptyState icon="people" title="Chưa có ai."/>
          : members.map(m => <li key={m.employee_uuid} className="flex items-center gap-2 rounded-ctl px-2 py-2 hover:bg-surface-2">
            <span className="grid flex-1 leading-tight"><strong className="text-[13px] font-medium text-ink">{m.display_name}</strong><small className="text-xs text-ink-2">{m.employee_code} · {m.team_name || 'Chưa có Team'}</small></span>
            {m.via === 'profile' ? <small className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] text-ink-2 ring-1 ring-line ring-inset">Theo hồ sơ</small>
              : canEdit ? <Button size="xs" variant="danger-soft" busy={busy === m.employee_uuid} onClick={() => change(m.employee_uuid, false)}>Bỏ kiêm nhiệm</Button>
              : <small className="text-[11px] text-ink-2">Kiêm nhiệm</small>}
          </li>)}
      </ul>
    </aside>
  </div>
}
