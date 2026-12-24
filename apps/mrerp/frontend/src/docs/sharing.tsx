// "Chia sẻ" pieces of Tài liệu (ADR-0152), moved here unchanged so Báo cáo uses the very same ones.
import { useState } from 'react'
import { Button, Select } from '../ui/kit'
import { cx } from '../ui/tw'
import { INP, LABEL, vnIncludes } from '../taskboard/shared'
import type { DocPerson, DocTeam, Permission, PersonShare, TeamShare, Visibility } from './api'

export const P = (d: string, size = 16) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d}/></svg>
export const ICON = {
  share: 'M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z',
  edit: 'M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z',
  trash: 'M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16',
  archive: 'M5 8h14M5 8a2 2 0 110-4h14a2 2 0 110 4M5 8v10a2 2 0 002 2h10a2 2 0 002-2V8m-9 4h4',
  restore: 'M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15',
  search: 'M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0', plus: 'M12 4v16m8-8H4', close: 'M6 18L18 6M6 6l12 12',
  menu: 'M4 6h16M4 12h16M4 18h16', back: 'M10 19l-7-7m0 0l7-7m-7 7h18', toc: 'M4 6h16M4 10h10M4 14h10M4 18h7',
  grid: 'M4 5a1 1 0 011-1h4a1 1 0 011 1v4a1 1 0 01-1 1H5a1 1 0 01-1-1V5zm10 0a1 1 0 011-1h4a1 1 0 011 1v4a1 1 0 01-1 1h-4a1 1 0 01-1-1V5zM4 15a1 1 0 011-1h4a1 1 0 011 1v4a1 1 0 01-1 1H5a1 1 0 01-1-1v-4zm10 0a1 1 0 011-1h4a1 1 0 011 1v4a1 1 0 01-1 1h-4a1 1 0 01-1-1v-4z',
  rows: 'M4 6h16M4 12h16M4 18h16', external: 'M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14',
  link: 'M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1',
  copy: 'M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z', check: 'M5 13l4 4L19 7',
}
export const Initial = ({ name, size = 'size-8' }: { name: string | null | undefined; size?: string }) => <span className={cx('grid shrink-0 place-items-center rounded-full bg-primary-transparent text-xs font-bold text-primary', size)}>{(name || '?')[0]}</span>
export const VIS_OPTIONS: { val: Visibility; icon: string; label: string; desc: string }[] = [
  { val: 'private', icon: '🔒', label: 'Riêng tư', desc: 'Chỉ bạn có thể xem' },
  { val: 'shared', icon: '🔗', label: 'Chia sẻ có chọn lọc', desc: 'Chỉ người hoặc Team được mời mới xem được' },
  { val: 'public', icon: '🌐', label: 'Công khai toàn công ty', desc: 'Tất cả mọi người đều xem được' },
]

// ─── People / Team pickers used by the share dialogs ─────────────────────────────────────────────────────────────
export function PersonSearch({ people, taken, onPick, id }: { people: DocPerson[]; taken: string[]; onPick: (p: DocPerson) => void; id: string }) {
  const [q, setQ] = useState('')
  const hits = q ? people.filter((p) => !taken.includes(p.id) && (vnIncludes(p.full_name, q) || vnIncludes(p.username, q))).slice(0, 8) : []
  return <div className="relative">
    <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3">{P(ICON.search)}</span>
    <input id={id} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm nhân viên để chia sẻ..." className={cx(INP, 'pl-9!')}/>
    {hits.length > 0 && <div className="absolute top-full right-0 left-0 z-10 mt-1 overflow-hidden rounded-xl border border-line bg-surface shadow-pop">
      {hits.map((p) => <button type="button" key={p.id} onClick={() => { onPick(p); setQ('') }} className="flex w-full cursor-pointer items-center gap-3 px-4 py-2.5 text-left transition hover:bg-primary-transparent">
        <Initial name={p.full_name}/>
        <span className="min-w-0"><span className="block truncate text-sm font-medium text-ink">{p.full_name}</span><span className="block truncate text-xs text-ink-3">{[p.position, p.team_name].filter(Boolean).join(' · ')}</span></span>
        <span className="ml-auto shrink-0 text-primary">{P(ICON.plus)}</span>
      </button>)}
    </div>}
  </div>
}
export function PersonList({ shares, withPermission, onPermission, onRemove }: { shares: PersonShare[]; withPermission: boolean; onPermission?: (id: string, p: Permission) => void; onRemove: (id: string) => void }) {
  if (!shares.length) return <p className="py-2 text-xs text-ink-3">Chưa chia sẻ với nhân sự nào</p>
  return <div className="space-y-2">{shares.map((s) => <div key={s.shared_with} className="flex items-center gap-3 rounded-lg border border-line bg-surface-2 px-3 py-2">
    <Initial name={s.full_name || s.username}/>
    <p className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{s.full_name || s.username}</p>
    {withPermission && onPermission && <Select aria-label="Quyền" value={s.permission} onChange={(e) => onPermission(s.shared_with, e.target.value as Permission)} wrapperClassName="shrink-0" className="h-7 rounded-lg! border-line! px-2 py-1 text-xs! text-ink-2">
      <option value="view">👁️ Xem</option><option value="edit">✏️ Sửa</option></Select>}
    <button type="button" aria-label="Gỡ chia sẻ" title="Gỡ chia sẻ" onClick={() => onRemove(s.shared_with)} className="shrink-0 cursor-pointer rounded-lg p-1.5 text-ink-3 transition hover:bg-danger-transparent hover:text-danger">{P(ICON.close)}</button>
  </div>)}</div>
}
export function TeamShares({ teams, shares, onAdd, onRemove, id }: { teams: DocTeam[]; shares: TeamShare[]; onAdd: (teamId: string) => void; onRemove: (teamId: string) => void; id: string }) {
  const [pick, setPick] = useState('')
  const free = teams.filter((t) => !shares.some((s) => s.team_id === t.id))
  return <div>
    <label className={LABEL} htmlFor={id}>Chia sẻ theo Team</label>
    <div className="mb-2 flex gap-2">
      <Select id={id} value={pick} onChange={(e) => setPick(e.target.value)} wrapperClassName="flex-1" className={INP}>
        <option value="">-- Chọn Team --</option>{free.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>
      <Button variant="primary" disabled={!pick} onClick={() => { onAdd(pick); setPick('') }}>Thêm</Button>
    </div>
    {shares.length ? <div className="flex flex-wrap gap-2">{shares.map((s) => <span key={s.team_id} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface-2 py-1 pr-1 pl-3 text-xs font-medium text-ink-2">
      👥 {s.team_name}<span className="text-ink-3">· Xem</span>
      <button type="button" aria-label={`Gỡ Team ${s.team_name}`} onClick={() => onRemove(s.team_id)} className="cursor-pointer rounded-full p-0.5 text-ink-3 hover:bg-danger-transparent hover:text-danger">{P(ICON.close, 12)}</button>
    </span>)}</div> : <p className="text-xs text-ink-3">Chưa chia sẻ Team nào</p>}
  </div>
}
export function VisibilityPick({ value, onChange }: { value: Visibility; onChange: (v: Visibility) => void }) {
  return <div>
    <span className={LABEL}>Quyền truy cập</span>
    <div className="space-y-2">{VIS_OPTIONS.map((v) => <button type="button" key={v.val} onClick={() => onChange(v.val)}
      className={cx('flex w-full cursor-pointer items-start gap-3 rounded-lg border-2 p-3 text-left transition', value === v.val ? 'border-primary bg-primary-transparent' : 'border-line hover:border-line-2')}>
      <span className="shrink-0 text-xl">{v.icon}</span>
      <span className="min-w-0"><span className={cx('block text-sm font-medium', value === v.val ? 'text-primary' : 'text-ink')}>{v.label}</span><span className="block text-xs text-ink-3">{v.desc}</span></span>
      {value === v.val && <span className="ml-auto shrink-0 text-primary">{P(ICON.check)}</span>}
    </button>)}</div>
  </div>
}
