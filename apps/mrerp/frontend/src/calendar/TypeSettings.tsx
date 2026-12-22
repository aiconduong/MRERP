/* Cài đặt lịch, as work.mrecom TypeSettings.jsx: manage Loại lịch (CEO / HR). The server checks the same rule. */
import { useState } from 'react'
import { AppIcon } from '../components/AppIcon'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Button, control, toast } from '../ui/kit'
import { cx } from '../ui/tw'
import { calendarApi } from './calendarApi'
import type { CalendarType } from './types'
import { PALETTE } from './calendarUtils'
import { Overlay, sectionTitle } from './ui'

export function TypeSettings({ types, canManage, onChanged, onClose }: { types: CalendarType[]; canManage: boolean; onChanged: () => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState('')
  const [color, setColor] = useState(PALETTE[types.length % PALETTE.length])
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState<CalendarType | null>(null)
  const message = (reason: unknown, fallback: string) => reason instanceof Error ? reason.message : fallback

  const add = async () => {
    if (!name.trim()) return toast('Nhập tên loại lịch', 'danger')
    setBusy(true)
    try { await calendarApi.createType(name.trim(), color); setName(''); setColor(PALETTE[(types.length + 1) % PALETTE.length]); await onChanged(); toast('Đã thêm loại lịch') }
    catch (reason) { toast(message(reason, 'Không thêm được'), 'danger') }
    setBusy(false)
  }
  const update = async (t: CalendarType, patch: Partial<Pick<CalendarType, 'name' | 'color'>>) => {
    try { await calendarApi.updateType(t.id, patch); await onChanged() } catch (reason) { toast(message(reason, 'Không lưu được'), 'danger') }
  }
  const remove = async () => {
    if (!removing) return
    setBusy(true)
    try { await calendarApi.deleteType(removing.id); await onChanged(); toast('Đã xoá loại lịch') } catch (reason) { toast(message(reason, 'Không xoá được'), 'danger') }
    setBusy(false); setRemoving(null)
  }

  return <Overlay onClose={onClose} busy={!!removing} label="Cài đặt lịch" className="max-h-[90vh] max-w-md">
    <div className="flex shrink-0 items-center justify-between border-b border-line px-5 py-3.5">
      <div><h3 className="text-[16px] font-semibold text-ink">Cài đặt lịch</h3><p className="text-xs text-ink-3">Loại lịch dùng khi tạo sự kiện và để lọc trên lịch</p></div>
      <Button variant="ghost" size="sm" square icon="close" aria-label="Đóng" onClick={onClose}/>
    </div>

    <div className="grid flex-1 content-start gap-2 overflow-y-auto px-5 py-4">
      {types.length === 0 && <p className="py-4 text-center text-sm text-ink-3">Chưa có loại lịch nào.</p>}
      {types.map(t => <div key={t.id} className="flex items-center gap-2">
        <label className="relative size-8 shrink-0 cursor-pointer rounded-md border border-line" style={{ background: t.color }} title={canManage ? 'Đổi màu' : undefined}>
          {canManage && <input type="color" aria-label={`Màu ${t.name}`} value={t.color} onChange={e => void update(t, { color: e.target.value })} className="absolute inset-0 h-full w-full cursor-pointer opacity-0"/>}
        </label>
        {canManage
          ? <input key={`${t.id}:${t.name}`} className={cx(control, 'flex-1')} aria-label={`Tên loại ${t.name}`} defaultValue={t.name}
              onBlur={e => { const v = e.target.value.trim(); if (v && v !== t.name) void update(t, { name: v }); else e.target.value = t.name }}
              onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}/>
          : <span className="flex-1 text-sm text-ink">{t.name}</span>}
        {canManage && t.kind !== 'checkin' && <Button variant="ghost" size="sm" square icon="trash" aria-label={`Xoá ${t.name}`} className="text-danger! hover:enabled:bg-danger-transparent!" onClick={() => setRemoving(t)}/>}
      </div>)}
    </div>

    {canManage ? <div className="grid shrink-0 gap-2.5 border-t border-line px-5 py-4">
      <p className={sectionTitle}>Thêm loại lịch</p>
      <div className="flex gap-2">
        <input className={cx(control, 'flex-1')} aria-label="Tên loại lịch mới" placeholder="VD: Lịch phỏng vấn, Lịch đào tạo…" value={name} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void add() }}/>
        <Button variant="dark" icon="plus" disabled={busy} onClick={() => void add()}>Thêm</Button>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {PALETTE.map(c => <button key={c} type="button" onClick={() => setColor(c)} aria-label={`Màu ${c}`} aria-pressed={color === c}
          className="grid size-6 cursor-pointer place-items-center rounded-full border-2 text-white" style={{ background: c, borderColor: color === c ? 'var(--color-ink)' : 'transparent' }}>
          {color === c && <AppIcon name="check" size={12}/>}
        </button>)}
      </div>
    </div> : <div className="flex shrink-0 items-center gap-1.5 border-t border-line px-5 py-3 text-xs text-ink-3"><AppIcon name="lock" size={12}/> Chỉ CEO / HR thêm hoặc sửa loại lịch.</div>}
    {removing && <ConfirmDialog title="Xoá loại lịch?" message={`Xoá loại "${removing.name}"? Sự kiện đang dùng loại này sẽ chuyển thành "chưa phân loại".`} confirmLabel="Xoá loại" busy={busy} onConfirm={() => void remove()} onCancel={() => setRemoving(null)}/>}
  </Overlay>
}
