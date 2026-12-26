// ADR-0154 (bổ sung 16–17/12/2026): office networks for "Thiết lập" — a named list HR edits row by row (people per network,
// click to see who). 19/12/2026 (user): the "Mạng ngoài văn phòng" box is gone from this screen.
import { useCallback, useEffect, useState } from 'react'
import { AppIcon } from '../components/AppIcon'
import { Button, toast } from '../ui/kit'
import { cx } from '../ui/tw'
import { errorText } from '../taskboard/api'
import { INP, useConfirm } from '../taskboard/shared'
import { type ClockNetwork, type NetworksData, clockApi } from './api'

const show = (entry: string) => (entry.endsWith('.') || entry.endsWith(':') ? `${entry}*` : entry)
// phone: [dot | name + IP | actions] then the counts under the name; wider: one line
const ROW = 'grid grid-cols-[8px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 px-3 py-2.5 sm:grid-cols-[8px_minmax(0,1fr)_11rem_auto]'
const STAT = 'col-start-2 row-start-2 text-xs text-ink-3 sm:col-start-3 sm:row-start-1 sm:text-right'
const ACT = 'col-start-3 row-start-1 row-span-2 sm:col-start-4 sm:row-span-1'
const iconBtn = 'grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg! border-0 bg-transparent text-ink-3 hover:bg-surface-2 hover:text-ink'

function People({ names, count }: { names: string[]; count: number }) {
  const [open, setOpen] = useState(false)
  return <>
    <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="cursor-pointer border-0 bg-transparent p-0 text-xs text-ink-2 hover:text-primary">
      <b className="font-semibold">{count}</b> người <span className={cx('inline-block align-middle transition-transform', open ? '-rotate-90' : 'rotate-90')}><AppIcon name="chevronRight" size={12} /></span>
    </button>
    {open && <span className="mt-1 block text-xs leading-relaxed text-ink-3">{names.join(', ')}{count > names.length ? ` +${count - names.length}` : ''}</span>}
  </>
}

function Row({ n, onRename, onRemove }: { n: ClockNetwork; onRename: (label: string) => Promise<void>; onRemove: () => void }) {
  const [edit, setEdit] = useState(false), [label, setLabel] = useState(n.label)
  const save = async () => { if (label.trim() !== n.label) await onRename(label.trim()); setEdit(false) }
  return (
    <li className={ROW}>
      <span className={cx('size-2 rounded-full', n.hidden ? 'bg-amber-500' : 'bg-emerald-500')} title={n.hidden ? 'Mạng ẩn — chỉ Admin thấy' : undefined} />
      <div className="min-w-0 flex-1">
        {edit ? (
          <input autoFocus value={label} onChange={e => setLabel(e.target.value)} onBlur={save} aria-label="Tên mạng" placeholder="Tên mạng"
            onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') { setLabel(n.label); setEdit(false) } }} className={cx(INP, 'py-1')} />
        ) : (
          <button type="button" onClick={() => setEdit(true)} className="flex max-w-full items-center gap-1.5 cursor-text border-0 bg-transparent p-0 text-left text-sm font-medium text-ink">
            <span className="truncate">{n.label || <span className="font-normal text-ink-3">Chưa đặt tên</span>}</span>
            {n.hidden && <span className="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold text-amber-700 bg-amber-50">Ẩn</span>}
          </button>
        )}
        <div className="text-[13px] text-ink-2 tabular-nums">{show(n.entry)}</div>
      </div>
      <div className={STAT}>
        {n.people ? <People names={n.names ?? []} count={n.people} /> : 'Chưa ai dùng'}
      </div>
      <div className={cx(ACT, 'flex')}>
        <button type="button" className={iconBtn} aria-label="Đổi tên" onClick={() => setEdit(true)}><AppIcon name="edit" size={15} /></button>
        <button type="button" className={cx(iconBtn, 'hover:text-danger')} aria-label="Xoá" onClick={onRemove}><AppIcon name="trash" size={15} /></button>
      </div>
    </li>
  )
}

export function ClockNetworks() {
  const [data, setData] = useState<NetworksData | null>(null)
  const [label, setLabel] = useState(''), [entry, setEntry] = useState(''), [hidden, setHidden] = useState(false), [busy, setBusy] = useState(false)
  const [confirm, confirmUi] = useConfirm()
  const load = useCallback(() => clockApi.networks(7).then(setData).catch(e => toast(errorText(e, 'Không tải được'), 'danger')), [])
  useEffect(() => { load() }, [load])

  const add = async (body: { entry?: string; current?: boolean; label?: string; hidden?: boolean }) => {
    setBusy(true)
    try { const r = await clockApi.addNetwork(body); toast(`Đã thêm ${show(r.entry)}${r.hidden ? ' (ẩn)' : ''}`); setLabel(''); setEntry(''); setHidden(false); await load() }
    catch (e) { toast(errorText(e, 'Không thêm được'), 'danger') }
    setBusy(false)
  }
  const rename = async (n: ClockNetwork, l: string) => {
    try { await clockApi.renameNetwork(n.id, l); await load() } catch (e) { toast(errorText(e, 'Không lưu được'), 'danger') }
  }
  const remove = async (n: ClockNetwork) => {
    if (!await confirm(`Xoá ${n.label || show(n.entry)}? Người đang dùng mạng này sẽ không chấm được.`, { danger: true, confirmLabel: 'Xoá' })) return
    try { await clockApi.removeNetwork(n.id); toast('Đã xoá'); await load() } catch (e) { toast(errorText(e, 'Không xoá được'), 'danger') }
  }

  if (!data) return <p className="m-0 py-4 text-sm text-ink-3">Đang tải…</p>
  return (
    <div className="grid" style={{ rowGap: 28 }}>
      {confirmUi}
      <section className="grid gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="m-0 text-sm font-semibold text-ink">Mạng văn phòng</h3>
          <span className={cx('ml-auto inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs', data.your_ok ? 'bg-emerald-50 text-emerald-700' : 'bg-surface-2 text-ink-2')}>
            <span className={cx('size-1.5 rounded-full', data.your_ok ? 'bg-emerald-500' : 'bg-ink-3')} />
            Máy này: <b className="font-semibold tabular-nums">{data.your_ip}</b>{data.your_ok ? '' : ' · chưa có'}
          </span>
          {!data.your_ok && <Button size="sm" busy={busy} onClick={() => add({ current: true, label: label.trim() })}>Thêm mạng này</Button>}
        </div>
        <div className="overflow-hidden rounded-xl border border-line">
          {data.networks.length ? (
            <ul className="m-0 list-none divide-y divide-line p-0">
              {data.networks.map(n => <Row key={n.id} n={n} onRename={l => rename(n, l)} onRemove={() => remove(n)} />)}
            </ul>
          ) : <p className="m-0 px-3 py-4 text-sm text-ink-3">Chưa có mạng nào, chưa ai chấm công được.</p>}
          <form className="flex flex-wrap items-center gap-2 border-t border-line bg-surface-2/60 p-2.5" onSubmit={e => { e.preventDefault(); if (entry.trim()) add({ entry: entry.trim(), label: label.trim(), hidden: data.can_hide && hidden }) }}>
            <input value={label} onChange={e => setLabel(e.target.value)} placeholder="Tên" aria-label="Tên mạng" className={cx(INP, 'min-w-0 flex-1 basis-40')} />
            <input value={entry} onChange={e => setEntry(e.target.value)} placeholder="IP (vd: 123.16.156.54)" aria-label="IP" inputMode="decimal" className={cx(INP, 'min-w-0 flex-1 basis-40 tabular-nums')} />
            {data.can_hide && <label className="flex shrink-0 cursor-pointer select-none items-center gap-1.5 text-xs text-ink-2" title="Mạng vẫn cho chấm công nhưng chỉ Admin thấy ở đây">
              <input type="checkbox" checked={hidden} onChange={e => setHidden(e.target.checked)} className="size-3.5 cursor-pointer accent-amber-500" />Ẩn
            </label>}
            <Button type="submit" variant="primary" icon="plus" disabled={!entry.trim()} busy={busy}>Thêm</Button>
          </form>
        </div>
      </section>
    </div>
  )
}
