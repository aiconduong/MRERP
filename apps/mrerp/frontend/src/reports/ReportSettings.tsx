// The Leader decides who sends what, and which headings a day / week / month report has. Each change is saved at once.
import { useEffect, useState } from 'react'
import { AppIcon } from '../components/AppIcon'
import { errorText } from '../taskboard/api'
import { Avatar } from '../taskboard/shared'
import { Button, EmptyState, Segmented, Skeleton, surface, toast } from '../ui/kit'
import { cx } from '../ui/tw'
import type { ReportKind } from './api'
import { checkinApi, type Duty, type DutyRow, type ReportSettings as Settings } from './checkinApi'
import { AddRow } from './deskParts'
import { KIND } from './period'

const COLUMNS: [Duty, string, string][] = [['checkin', 'Check-in', 'Check-in'], ['day', 'Ngày', 'Báo cáo ngày'], ['week', 'Tuần', 'Báo cáo tuần'], ['month', 'Tháng', 'Báo cáo tháng'], ['role', 'Ads Test', 'Báo cáo Ads / Test']]
const READY = ['Kết quả đạt được', 'Việc đang làm', 'Số liệu chính', 'Khó khăn', 'Cần hỗ trợ', 'Kế hoạch tiếp theo']
const MAX = 8
const can = (r: DutyRow, d: Duty) => d !== 'role' || !!r.role

export function ReportSettings({ onSaved }: { onSaved: () => void }) {
  const [data, setData] = useState<Settings | null>(null)
  const [failed, setFailed] = useState('')
  const [kind, setKind] = useState<ReportKind>('week')
  const load = () => { setFailed(''); checkinApi.settings().then(setData).catch((e) => setFailed(errorText(e, 'Chưa tải được cài đặt'))) }
  useEffect(load, [])
  const save = async (next: Settings, job: Promise<Settings>) => {
    setData(next)
    try { setData(await job); onSaved() } catch (e) { toast(errorText(e, 'Chưa lưu được'), 'danger'); load() }
  }
  if (failed) return <div className={surface}><EmptyState icon="feed" title={failed} action={<Button onClick={load}>Tải lại</Button>}/></div>
  if (!data) return <div className={cx(surface, 'grid gap-4 p-5')} role="status" aria-label="Đang tải">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-6 w-full"/>)}</div>
  const duty = (rows: DutyRow[], d: Duty, on: boolean) => { const ids = rows.filter((r) => can(r, d)).map((r) => r.person.id); void save({ ...data, rows: data.rows.map((r) => ids.includes(r.person.id) ? { ...r, on: { ...r.on, [d]: on } } : r) }, checkinApi.duty(ids, d, on)) }
  const list = data.sections[kind], write = (sections: string[]) => void save({ ...data, sections: { ...data.sections, [kind]: sections } }, checkinApi.sections(kind, sections))
  const add = async (v: string) => { if (list.some((x) => x.toLowerCase() === v.toLowerCase())) toast('Mục này đã có', 'info'); else write([...list, v]) }
  const left = READY.filter((x) => !list.includes(x)), columns = COLUMNS.filter(([d]) => data.rows.some((r) => can(r, d)))
  const cell = 'w-11 px-0 py-1 text-center sm:w-24', tool = 'grid size-8 cursor-pointer place-items-center rounded-lg text-ink-3 hover:bg-surface-2 hover:text-ink disabled:cursor-not-allowed disabled:opacity-30'
  return <div className="mx-auto grid w-full max-w-[880px] gap-4">
    <section className={cx(surface, 'overflow-hidden')} aria-label="Ai phải gửi">
      <h2 className="border-b border-line px-4 py-3 text-[15px] font-semibold text-ink sm:px-5">Ai phải gửi</h2>
      {!data.rows.length ? <EmptyState icon="people" title="Team chưa có nhân sự"/> : <table className="w-full table-fixed border-collapse max-sm:mr-1 max-sm:w-[calc(100%-4px)]">
        <thead><tr className="border-b border-line bg-surface-2 text-xs font-medium text-ink-2"><th scope="col" className="px-4 py-2 text-left font-medium sm:px-5">Nhân sự</th>
          {columns.map(([d, short]) => <th key={d} scope="col" className={cx(cell, 'align-bottom text-[11px] leading-4 font-medium sm:text-xs')}>{short}</th>)}</tr></thead>
        <tbody className="divide-y divide-line">
          <tr className="border-b border-line"><th scope="row" className="px-4 text-left text-sm font-medium text-ink-2 sm:px-5">Cả Team</th>
            {columns.map(([d, , full]) => { const who = data.rows.filter((r) => can(r, d)), n = who.filter((r) => r.on[d]).length
              return <td key={d} className={cell}><Box label={`Cả Team gửi ${full}`} on={n === who.length} some={n > 0 && n < who.length} onChange={() => duty(who, d, n < who.length)}/></td> })}</tr>
          {data.rows.map((r) => <tr key={r.person.id} className="hover:bg-surface-2">
            <th scope="row" className="px-4 py-2 text-left font-normal sm:px-5"><span className="flex items-center gap-3"><span className="max-sm:hidden"><Avatar name={r.person.full_name} seed={r.person.username} size={32}/></span>
              <span className="grid min-w-0"><b className="text-sm leading-5 font-semibold text-ink sm:truncate">{r.person.full_name}</b><span className="truncate text-xs text-ink-3">{r.person.position}</span></span></span></th>
            {columns.map(([d, , full]) => <td key={d} className={cell}>{can(r, d) && <Box label={`${r.person.full_name} gửi ${full}`} on={r.on[d]} onChange={(on) => duty([r], d, on)}/>}</td>)}
          </tr>)}
        </tbody></table>}
    </section>
    <section className={surface} aria-label="Đầu mục báo cáo">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 border-b border-line px-4 py-3 sm:px-5"><h2 className="text-[15px] font-semibold text-ink">Đầu mục báo cáo</h2>
        <Segmented label="Loại báo cáo" value={kind} options={(['day', 'week', 'month'] as const).map((k) => [k, KIND[k].tab] as const)} onChange={setKind}/></div>
      <div className="grid gap-4 p-4 sm:p-5">
        <div className="rounded-lg border border-line">
          {list.length > 0 && <ol className="divide-y divide-line" aria-label={`Đầu mục ${KIND[kind].title}`}>{list.map((x, i) => <li key={x} className="flex items-center gap-3 py-1.5 pr-2 pl-3">
            <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-full bg-primary-transparent text-[13px] font-semibold text-primary tabular-nums">{i + 1}</span><span className="min-w-0 flex-1 text-sm font-medium break-words text-ink">{x}</span>
            <button type="button" className={tool} disabled={!i} aria-label={`Đưa ${x} lên trên`} onClick={() => write(list.map((v, j) => j === i - 1 ? x : j === i ? list[i - 1] : v))}><AppIcon name="chevronUp" size={16}/></button>
            <button type="button" className={cx(tool, 'hover:text-danger')} aria-label={`Bỏ ${x}`} onClick={() => write(list.filter((v) => v !== x))}><AppIcon name="close" size={15}/></button></li>)}</ol>}
          {list.length < MAX && <AddRow label="Thêm đầu mục" onAdd={add}/>}
        </div>
        {left.length > 0 && list.length < MAX && <div className="flex flex-wrap gap-2" role="group" aria-label="Đầu mục có sẵn">{left.map((x) => <button key={x} type="button" onClick={() => void add(x)} className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-dashed border-line-2 px-3 text-[13px] font-medium text-ink-2 hover:border-primary hover:text-primary"><AppIcon name="plus" size={13}/>{x}</button>)}</div>}
      </div>
    </section>
  </div>
}

function Box({ label, on, some, onChange }: { label: string; on: boolean; some?: boolean; onChange: (on: boolean) => void }) {
  return <label className="mx-auto grid size-10 cursor-pointer place-items-center"><input type="checkbox" aria-label={label} checked={on} ref={(x) => { if (x) x.indeterminate = !!some }} onChange={(e) => onChange(e.target.checked)} className="size-[18px] cursor-pointer accent-primary"/></label>
}
