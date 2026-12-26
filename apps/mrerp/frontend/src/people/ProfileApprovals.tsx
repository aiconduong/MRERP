import { useEffect, useState } from 'react'
import { api } from '../api'
import type { ProfileApproval, ProfileState } from '../types'
import { profileLabels } from '../profile/ProfileFields'
import { AppIcon } from '../components/AppIcon'
import { FilterTabs } from '../ui/FilterCards'
import { Avatar, Button, control, EmptyState, Notice, SearchField, Skeleton, toast } from '../ui/kit'
import { cx } from '../ui/tw'

const vn = (value?: string | null) => value ? new Date(value).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—'
const short = (name: string) => name.split(' ').map(part => part[0]).join('').slice(-2).toUpperCase()

/** HCNS (the people listed for the company, one approval is enough): who waits, who is not done, who is in. */
export function ProfileApprovals({ onCount }: { onCount: (waiting: number) => void }) {
  const [rows, setRows] = useState<ProfileApproval[] | null>(null)
  const [state, setState] = useState<ProfileState>('waiting')
  const [open, setOpen] = useState('')
  const [term, setTerm] = useState('')
  const [back, setBack] = useState<{ uuid: string; note: string } | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const take = (list: ProfileApproval[]) => { setRows(list); onCount(list.filter(row => row.state === 'waiting').length) }
  const say = (reason: unknown) => setError(reason instanceof Error ? reason.message : 'Chưa làm được.')
  useEffect(() => { api.profileApprovals().then(take).catch(say) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (key: string, work: () => Promise<ProfileApproval[]>, done: string) => { setBusy(key); setError(''); try { take(await work()); setBack(null); toast(done) } catch (reason) { say(reason) } finally { setBusy('') } }
  const of = (key: ProfileState) => (rows ?? []).filter(row => row.state === key)
  const word = term.trim().toLocaleLowerCase('vi')
  const shown = of(state).filter(row => !word || `${row.display_name} ${row.employee_code} ${row.team_name}`.toLocaleLowerCase('vi').includes(word))
  const ready = state === 'waiting' ? shown : []
  return <section aria-label="Duyệt hồ sơ" aria-busy={!rows}>
    <div className="border-b border-line"><FilterTabs label="Lọc hồ sơ" value={state} loading={!rows} onPick={key => { setState(key); setBack(null) }} options={[{ key: 'waiting', label: 'Chờ duyệt', count: of('waiting').length }, { key: 'filling', label: 'Chưa gửi', count: of('filling').length }, { key: 'approved', label: 'Đã duyệt', count: of('approved').length }]}/></div>
    <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
      <SearchField wrapperClassName="w-72 max-sm:w-full" aria-label="Tìm hồ sơ" placeholder="Tìm theo tên, mã hoặc Team" value={term} onChange={e => setTerm(e.target.value)}/>
      {ready.length > 1 && <Button variant="primary" className="ml-auto max-sm:ml-0 max-sm:w-full" busy={busy === 'all'} disabled={!!busy} onClick={() => void act('all', () => api.approveProfiles(ready.map(row => row.uuid)), `Đã duyệt ${ready.length} hồ sơ.`)}>Duyệt cả {ready.length} hồ sơ</Button>}
    </div>
    {error && <div className="p-4"><Notice onClose={() => setError('')}>{error}</Notice></div>}
    {!rows ? !error && <div className="grid gap-3 p-5">{[0, 1, 2, 3].map(key => <Skeleton key={key} className="h-10 w-full"/>)}</div>
      : shown.length === 0 ? <EmptyState icon="check" title={word ? 'Không có hồ sơ phù hợp' : state === 'waiting' ? 'Không còn hồ sơ chờ duyệt' : 'Chưa có hồ sơ nào'}/>
      : <ul className="m-0 list-none divide-y divide-line p-0">{shown.map(row => { const on = open === row.uuid
        return <li key={row.uuid}>
          <div className="flex items-center gap-3 px-5 py-3 max-sm:flex-wrap max-sm:px-4">
            <button type="button" aria-expanded={on} onClick={() => setOpen(on ? '' : row.uuid)} className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 border-0 bg-transparent p-0 text-left max-sm:basis-full">
              <Avatar name={short(row.display_name || row.employee_code)} seed={row.employee_code} size={36}/>
              <span className="grid min-w-0 flex-1"><strong className="truncate text-sm font-semibold text-ink">{row.display_name || 'Chưa có họ tên'}</strong><small className="truncate text-xs text-ink-3"><span className="font-mono">{row.employee_code}</span>{row.team_name && ` · ${row.team_name}`}</small></span>
              <span className={cx('text-[13px] max-md:hidden', row.state === 'filling' ? 'text-warning' : 'text-ink-3')}>{row.state === 'waiting' ? `Gửi ${vn(row.confirmed_at)}` : row.state === 'approved' ? `${row.approved_by} · ${vn(row.approved_at)}` : row.return_note ? 'Đã trả lại' : row.missing.length ? `Thiếu ${row.missing.length} mục` : 'Chưa xác nhận'}</span>
              <span className={cx('text-ink-3 transition-transform', on && 'rotate-90')}><AppIcon name="chevronRight" size={16}/></span>
            </button>
            {row.state === 'waiting' && <div className="flex gap-2 max-sm:w-full max-sm:*:flex-1"><Button size="sm" disabled={!!busy} onClick={() => { setOpen(row.uuid); setBack({ uuid: row.uuid, note: '' }) }}>Trả lại</Button><Button size="sm" variant="primary" busy={busy === row.uuid} disabled={!!busy} onClick={() => void act(row.uuid, () => api.approveProfiles([row.uuid]), `Đã duyệt ${row.display_name}.`)}>Duyệt</Button></div>}
          </div>
          {on && <div className="grid gap-4 border-t border-line bg-surface-2 px-5 py-4 max-sm:px-4">
            <div className="flex flex-wrap gap-x-8 gap-y-4">
              <dl className="m-0 grid min-w-64 flex-1 gap-x-8 gap-y-3 sm:grid-cols-2">{([['display_name', row.display_name], ['date_of_birth', row.date_of_birth ? vn(row.date_of_birth) : ''], ['phone', row.phone], ['email', row.email], ['bank_name', row.bank_name], ['bank_account', row.bank_account], ['address', row.address]] as const).map(([key, value]) =>
                <div key={key} className={cx('grid min-w-0 gap-0.5', key === 'address' && 'sm:col-span-2')}><dt className="text-xs text-ink-3">{profileLabels[key]}</dt><dd className={cx('m-0 text-sm break-words', value ? 'text-ink' : 'text-danger')}>{value || 'Chưa điền'}</dd></div>)}</dl>
              <div className="grid content-start gap-1.5"><span className="text-xs text-ink-3">{profileLabels.bank_qr}</span>{row.bank_qr_url ? <a href={row.bank_qr_url} target="_blank" rel="noreferrer"><img src={row.bank_qr_url} alt={`Mã QR của ${row.display_name}`} className="size-32 rounded-lg bg-white object-contain ring-1 ring-line"/></a> : <span className="text-sm text-danger">Chưa tải lên</span>}</div>
            </div>
            {row.return_note && row.state === 'filling' && <Notice tone="warning">Đã trả lại: {row.return_note}</Notice>}
            {back?.uuid === row.uuid && <form className="flex flex-wrap items-center gap-2" onSubmit={e => { e.preventDefault(); void act(row.uuid, () => api.returnProfile(row.uuid, back.note.trim()), `Đã trả lại ${row.display_name}.`) }}>
              <input autoFocus aria-label="Cần sửa gì" placeholder="Cần sửa gì?" className={cx(control, 'min-w-56 flex-1')} maxLength={300} value={back.note} onChange={e => setBack({ ...back, note: e.target.value })}/>
              <Button type="submit" variant="primary" busy={busy === row.uuid} disabled={back.note.trim().length < 3 || !!busy}>Gửi trả lại</Button><Button variant="ghost" onClick={() => setBack(null)}>Hủy</Button>
            </form>}
          </div>}
        </li> })}</ul>}
  </section>
}
