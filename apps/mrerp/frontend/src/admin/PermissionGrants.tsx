import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Modal, ModalHeader, useDebounced } from '../taskboard/shared'
import type { Employee, MatrixData, PermissionGrant } from '../types'
import { Badge, Button, EmptyState, Notice, SearchField, Segmented, Select, Skeleton, control, surface, td, th, toast } from '../ui/kit'
import { cx } from '../ui/tw'

const STATUS_BADGE: Record<PermissionGrant['status'], { label: string; tone: string }> = {
  active: { label: 'Đang hiệu lực', tone: 'official' },
  expired: { label: 'Hết hạn', tone: 'probation' },
  revoked: { label: 'Đã thu hồi', tone: 'terminated' },
}

function fmtExpires(iso: string | null) {
  if (!iso) return 'Không thời hạn'
  const [y, m, d] = iso.split('-')
  return y && m && d ? `${d}/${m}/${y}` : iso
}

function todayVN() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
}

export function PermissionGrants({ canEdit, ownId }: { canEdit: boolean; ownId: string }) {
  const [statusFilter, setStatusFilter] = useState<'active' | 'all'>('active')
  const [query, setQuery] = useState('')
  const [rows, setRows] = useState<PermissionGrant[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [revoking, setRevoking] = useState<PermissionGrant | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true); setError('')
    try { setRows(await api.adminGrants(statusFilter)) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Không tải được quyền riêng.') }
    finally { setLoading(false) }
  }, [statusFilter])

  useEffect(() => { void load() }, [load])

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('vi')
    return (rows ?? []).filter((r) => !q || `${r.employee.display_name} ${r.employee.employee_code}`.toLocaleLowerCase('vi').includes(q))
  }, [rows, query])

  async function confirmRevoke() {
    if (!revoking || busy) return
    setBusy(true)
    try {
      await api.revokeGrant(revoking.uuid)
      toast('Đã thu hồi quyền riêng')
      setRevoking(null)
      await load()
    } catch (reason) {
      toast(reason instanceof Error ? reason.message : 'Không thu hồi được.', 'danger')
    } finally { setBusy(false) }
  }

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2.5">
        <Segmented label="Trạng thái quyền riêng" value={statusFilter} onChange={setStatusFilter} options={[['active', 'Đang hiệu lực'], ['all', 'Tất cả']] as const}/>
        <SearchField wrapperClassName="w-full sm:w-64" placeholder="Tìm theo tên hoặc mã…" aria-label="Tìm nhân sự" value={query} onChange={(e) => setQuery(e.target.value)}/>
        {canEdit && <Button variant="primary" icon="plus" className="ml-auto" onClick={() => setCreateOpen(true)}>Cấp quyền riêng</Button>}
      </div>

      {!canEdit && <Notice tone="info">Bạn chỉ xem được. Cấp hoặc thu hồi quyền riêng cần CEO hoặc Quản trị.</Notice>}

      {error ? (
        <Notice tone="danger"><div className="flex flex-wrap items-center justify-between gap-2"><span>{error}</span><Button size="xs" variant="secondary" onClick={() => void load()}>Thử lại</Button></div></Notice>
      ) : loading && !rows ? (
        <Skeleton className="h-64 rounded-card!"/>
      ) : filtered.length === 0 ? (
        <div className={surface}><EmptyState icon="shield" title={query.trim() ? 'Không tìm thấy quyền riêng phù hợp.' : 'Chưa có quyền riêng nào.'}/></div>
      ) : (
        <div className={cx(surface, 'overflow-hidden')}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-separate border-spacing-0">
              <thead>
                <tr>
                  <th scope="col" className={th}>Người</th>
                  <th scope="col" className={th}>Quyền</th>
                  <th scope="col" className={th}>Hết hạn</th>
                  <th scope="col" className={th}>Trạng thái</th>
                  <th scope="col" className={th}>Ghi chú / Người cấp</th>
                  {canEdit && <th scope="col" className={cx(th, 'text-right')}>Thao tác</th>}
                </tr>
              </thead>
              <tbody>
                {filtered.map((g) => {
                  const st = STATUS_BADGE[g.status]
                  return (
                    <tr key={g.uuid} className="hover:bg-surface-2/60">
                      <td className={td}>
                        <div className="grid leading-tight">
                          <strong className="font-medium text-ink">{g.employee.display_name || g.employee.employee_code}</strong>
                          <small className="text-xs text-ink-3">{g.employee.employee_code}{g.employee.team_name ? ` · ${g.employee.team_name}` : ''}</small>
                        </div>
                      </td>
                      <td className={td}>
                        <div className="grid leading-tight">
                          <span className="font-medium text-ink">{g.label}</span>
                          <small className="text-xs text-ink-3">{g.module}</small>
                        </div>
                      </td>
                      <td className={cx(td, 'whitespace-nowrap tabular-nums')}>{fmtExpires(g.expires_on)}</td>
                      <td className={td}><Badge tone={st.tone}>{st.label}</Badge></td>
                      <td className={td}>
                        <div className="grid max-w-[260px] leading-tight">
                          {g.note && <span className="text-xs text-ink break-words">{g.note}</span>}
                          <small className="text-xs text-ink-3">{g.granted_by ? `Cấp bởi ${g.granted_by}` : '—'}</small>
                        </div>
                      </td>
                      {canEdit && (
                        <td className={cx(td, 'text-right')}>
                          {g.status === 'active' && <Button size="xs" variant="danger-soft" onClick={() => setRevoking(g)}>Thu hồi</Button>}
                        </td>
                      )}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {createOpen && (
        <CreateGrantModal
          ownId={ownId}
          onClose={() => setCreateOpen(false)}
          onCreated={() => { setCreateOpen(false); toast('Đã cấp quyền riêng'); void load() }}
        />
      )}
      {revoking && (
        <ConfirmDialog
          icon="shield"
          title="Thu hồi quyền riêng?"
          message={`Thu hồi quyền “${revoking.label}” của ${revoking.employee.display_name || revoking.employee.employee_code}?`}
          confirmLabel="Thu hồi"
          busyLabel="Đang thu hồi…"
          busy={busy}
          onCancel={() => setRevoking(null)}
          onConfirm={() => void confirmRevoke()}
        />
      )}
    </div>
  )
}

function CreateGrantModal({ ownId, onClose, onCreated }: { ownId: string; onClose: () => void; onCreated: () => void }) {
  const [matrix, setMatrix] = useState<MatrixData | null>(null)
  const [empQuery, setEmpQuery] = useState('')
  const debouncedEmp = useDebounced(empQuery, 250)
  const [empResults, setEmpResults] = useState<Employee[]>([])
  const [selectedEmp, setSelectedEmp] = useState<Employee | null>(null)
  const [code, setCode] = useState('')
  const [expiresOn, setExpiresOn] = useState('')
  const [note, setNote] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    api.adminMatrix().then(setMatrix).catch((r) => setError(r instanceof Error ? r.message : 'Không tải được danh mục quyền.'))
  }, [])

  useEffect(() => {
    const q = debouncedEmp.trim()
    if (selectedEmp || q.length < 1) { setEmpResults([]); return }
    api.allEmployees(q)
      .then((rows) => setEmpResults(rows.filter((e) => ['probation', 'official'].includes(e.employment_status ?? '') && e.uuid !== ownId).slice(0, 8)))
      .catch(() => setEmpResults([]))
  }, [debouncedEmp, selectedEmp, ownId])

  const selectedRow = useMemo(() => (matrix?.rows ?? []).find((r) => r.code === code) ?? null, [matrix, code])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedEmp || !code || submitting) return
    setSubmitting(true); setError('')
    try {
      await api.createGrant({
        employee_uuid: selectedEmp.uuid,
        code,
        expires_on: expiresOn || null,
        note: note.trim(),
      })
      onCreated()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Không cấp được quyền riêng.')
    } finally { setSubmitting(false) }
  }

  return (
    <Modal onClose={() => { if (!submitting) onClose() }} className="max-w-lg">
      <ModalHeader title="Cấp quyền riêng" onClose={() => { if (!submitting) onClose() }}/>
      <form onSubmit={submit} className="grid min-h-0 gap-4 overflow-y-auto p-5">
        {error && <Notice tone="danger">{error}</Notice>}

        <div className="grid gap-1.5 text-xs font-medium text-ink-2">
          <span>Nhân sự</span>
          {selectedEmp ? (
            <div className="flex items-center justify-between gap-2 rounded-ctl border border-line-2 bg-surface-2 px-3 py-2 text-sm text-ink">
              <span><strong>{selectedEmp.display_name}</strong> <small className="text-ink-3">({selectedEmp.employee_code}{selectedEmp.team_name ? ` · ${selectedEmp.team_name}` : ''})</small></span>
              <Button size="xs" variant="secondary" disabled={submitting} onClick={() => { setSelectedEmp(null); setEmpQuery('') }}>Đổi</Button>
            </div>
          ) : (
            <div className="grid gap-1.5">
              <SearchField placeholder="Tìm tên hoặc mã nhân sự…" value={empQuery} onChange={(e) => setEmpQuery(e.target.value)} disabled={submitting} autoFocus/>
              {empResults.length > 0 && (
                <ul className="max-h-44 overflow-auto rounded-ctl border border-line bg-surface p-1 shadow-xs">
                  {empResults.map((e) => (
                    <li key={e.uuid}>
                      <button
                        type="button"
                        onClick={() => { setSelectedEmp(e); setEmpResults([]) }}
                        className="flex w-full cursor-pointer items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-surface-2"
                      >
                        <strong className="font-medium text-ink">{e.display_name}</strong>
                        <span className="text-ink-3">{e.employee_code}{e.team_name ? ` · ${e.team_name}` : ''}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        <label className="grid gap-1.5 text-xs font-medium text-ink-2">
          <span>Quyền</span>
          <Select value={code} onChange={(e) => setCode(e.target.value)} disabled={submitting || !matrix}>
            <option value="">Chọn quyền…</option>
            {(matrix?.modules ?? []).map((mod) => {
              const items = (matrix?.rows ?? []).filter((r) => r.module === mod)
              return items.length ? (
                <optgroup key={mod} label={mod}>
                  {items.map((r) => <option key={r.code} value={r.code}>{r.sensitive ? '⚠ ' : ''}{r.label}</option>)}
                </optgroup>
              ) : null
            })}
          </Select>
          {selectedRow && <small className="text-xs font-normal text-ink-3">{selectedRow.hint}</small>}
          {selectedRow?.sensitive && <Notice tone="warning">Quyền nhạy cảm: kiểm tra kỹ trước khi cấp.{selectedRow.also ? ` Kèm theo: ${selectedRow.also}.` : ''}</Notice>}
        </label>

        <label className="grid gap-1.5 text-xs font-medium text-ink-2">
          <span>Hết hạn (để trống nếu không thời hạn)</span>
          <input type="date" className={control} min={todayVN()} value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} disabled={submitting}/>
        </label>

        <label className="grid gap-1.5 text-xs font-medium text-ink-2">
          <span>Ghi chú</span>
          <textarea className={cx(control, 'h-auto max-h-[40dvh] min-h-[76px] resize-y py-2')} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Lý do cấp quyền…" disabled={submitting}/>
        </label>

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="secondary" disabled={submitting} onClick={onClose}>Hủy</Button>
          <Button type="submit" variant="primary" busy={submitting} disabled={!selectedEmp || !code || submitting}>Cấp quyền</Button>
        </div>
      </form>
    </Modal>
  )
}
