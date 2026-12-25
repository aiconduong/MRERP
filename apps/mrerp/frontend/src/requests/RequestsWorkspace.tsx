import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { api } from '../api'
import { AppIcon } from '../components/AppIcon'
import type { ApprovalFormOptions, ApprovalKind, ApprovalRequest, ApprovalRequestDetail, Session } from '../types'
import { Button, Notice, PageHeader, Skeleton, StatCard, surface } from '../ui/kit'
import { oneOf, useKept } from '../ui/kept'
import { cx } from '../ui/tw'
import { RecurringList } from './RecurringList'
import { RequestArchive } from './RequestArchive'
import { RequestDrawer } from './RequestDrawer'
import { RequestForm } from './RequestForm'
import { RequestFunds } from './RequestFunds'
import { RequestLedger } from './RequestLedger'
import { RequestSettings } from './RequestSettings'
import { MonthTotals, WeekSpending } from './SpendingReport'
import { errorText, short } from './format'
import { ListSkeleton } from './ui'

type View = 'todo' | 'list' | 'rec' | 'sum' | 'week' | 'arc' | 'funds' | 'set' | 'new'

/** ADR-0093 "Yêu cầu": one ERP menu item, horizontal tabs, rules enforced by the server. */
export function RequestsWorkspace({ session, target }: { session: Session; target?: { uuid: string; revision: number } | null }) {
  const [options, setOptions] = useState<ApprovalFormOptions | null>(null)
  const [view, setView] = useKept<View>(session.employee_uuid ?? '', 'requests.view', () => 'todo', oneOf('todo', 'list', 'rec', 'sum', 'week', 'arc', 'funds', 'set'))
  const [mineOnly, setMineOnly] = useState(false)
  const [rows, setRows] = useState<ApprovalRequest[] | null>(null)
  const [selected, setSelected] = useState<ApprovalRequestDetail | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [draft, setDraft] = useState<{ kind: ApprovalKind; parent?: string } | null>(null)

  const loadOptions = useCallback(() => api.approvalOptions().then(setOptions).catch(reason => setError(errorText(reason, 'Không tải được trang Yêu cầu.'))), [])
  useEffect(() => { void loadOptions() }, [loadOptions])

  const seesOthers = options?.sees_others ?? false
  const loadRows = useCallback(async (keep?: string) => {
    if (view !== 'todo' && view !== 'list') return
    setRows(null)
    setError('')
    try {
      const scope = view === 'todo' ? 'todo' : mineOnly || !seesOthers ? 'mine' : 'all'
      const list = await api.approvalRequests(scope)
      setRows(list)
      const pick = keep ?? list[0]?.uuid
      setSelected(pick ? await api.approvalRequest(pick).catch(() => null) : null)
    } catch (reason) {
      setError(errorText(reason, 'Không tải được danh sách yêu cầu.'))
      setRows([])
    }
  }, [view, mineOnly, seesOthers])
  useEffect(() => { if (options) void loadRows() }, [loadRows, options])

  // A notification opens its request in the list.
  useEffect(() => {
    if (!target) return
    setView('list')
    api.approvalRequest(target.uuid).then(setSelected).catch(() => undefined)
  }, [target])

  async function select(uuid: string) {
    try { setSelected(await api.approvalRequest(uuid)) } catch (reason) { setError(errorText(reason)) }
  }
  function changed(next: ApprovalRequestDetail) {
    setSelected(next)
    // ADR-0208: a differing amount stays at the paying step, so it did not move on to anybody.
    setNotice(next.mismatch?.pending ? `${next.code}: đã gửi Sếp duyệt xử bill lệch.` : selected?.mismatch?.pending && next.status === 'in_review' ? `${next.code} đã trả lại người chi kèm lý do.` : next.status === 'approved' ? `${next.code}: ${next.status_label.toLowerCase()}.` : next.status === 'refused' ? `${next.code} không được duyệt.` : next.status === 'rejected' ? `${next.code} đã trả về người tạo kèm lý do.` : next.step_key === 'buyer' && next.status === 'in_review' && next.current_step === selected?.current_step ? `${next.code}: đã cập nhật báo giá.` : next.status === 'cancelled' ? `${next.code} đã huỷ.` : `${next.code} chuyển tới ${next.step_label}${next.round > 1 ? ` (lần trình ${next.round})` : ''}. Đã báo người duyệt.`)
    void loadOptions()
    void loadRows(next.uuid)
  }

  // F5 may bring back a tab this person lost the right to since.
  const lost = !!options && ((view === 'funds' && !options.can_view_funds) || ((view === 'sum' || view === 'week') && !options.can_view_report)
    || (view === 'arc' && !options.can_view_archive) || (view === 'set' && !options.can_manage_settings))
  useEffect(() => { if (lost) setView('todo') }) // no list of deps: it does nothing unless `lost`

  const header = (actions?: ReactNode) => <PageHeader title="Yêu cầu" crumbs={['MRERP', 'Văn phòng']} actions={actions}/>

  if (error && !options) return <section className="tw grid gap-5 pb-12">{header()}<Notice><span className="flex flex-wrap items-center justify-between gap-3">{error}<Button size="sm" variant="secondary" onClick={() => void loadOptions()}>Thử lại</Button></span></Notice></section>
  if (!options) return <section className="tw grid gap-5 pb-12">{header()}
    <div role="status" className="grid gap-4"><span className="sr-only">Đang tải…</span>
      <div className="grid grid-cols-4 gap-4 max-xl:grid-cols-2">{[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-[104px] rounded-card"/>)}</div>
      <Skeleton className="h-[420px] rounded-card"/></div>
  </section>

  const tabs: [View, string, number?][] = [['todo', 'Cần tôi xử lý', options.todo_count], ['list', options.sees_others ? 'Yêu cầu' : 'Yêu cầu của tôi'], ['rec', 'Khoản định kỳ']]
  if (options.can_view_report) tabs.push(['sum', 'Tổng chi'], ['week', 'Chi trong tuần'])
  if (options.can_view_funds) tabs.push(['funds', 'Quỹ'])
  if (options.can_view_archive) tabs.push(['arc', 'Lưu trữ'])
  if (options.can_manage_settings) tabs.push(['set', 'Cài đặt'])
  const dueToday = view === 'todo' ? (rows ?? []).filter(r => r.status === 'in_review' && !r.already_paid && r.due_date && new Date(`${r.due_date}T23:59:59`) <= new Date(new Date().setHours(23, 59, 59))) : []
  const listing = view === 'todo' || view === 'list'
  const list = rows ?? []
  const inReview = list.filter(r => r.status === 'in_review').length
  const overdue = list.filter(r => r.status === 'in_review' && !r.already_paid && r.due_date && r.due_date < new Date().toLocaleDateString('sv-SE')).length
  const total = list.reduce((sum, r) => sum + (r.amount ?? 0), 0)

  return <section className="tw grid gap-5 pb-12">
    {header(<Button variant="primary" icon="plus" onClick={() => { setDraft(null); setView('new') }} aria-label="Tạo yêu cầu"><span className="max-sm:hidden">Tạo yêu cầu</span></Button>)}

    {listing && <div className="grid grid-cols-4 gap-4 max-xl:grid-cols-2 max-sm:gap-2.5">
      <StatCard icon="bell" label="Chờ tôi" tone="warning" value={options.todo_count} hint={options.todo_count ? 'Tới lượt bạn hoặc bị trả về' : 'Không còn việc chờ'}/>
      <StatCard icon="progress" label="Đang duyệt" tone="primary" loading={!rows} value={inReview} share={list.length ? inReview / list.length : 0} hint={rows ? `${list.length} yêu cầu trong danh sách` : ' '}/>
      <StatCard icon="calendar" label="Quá ngày" tone={overdue ? 'danger' : 'neutral'} loading={!rows} value={overdue} hint={overdue ? 'Đang duyệt mà đã qua ngày cần' : 'Không có yêu cầu trễ'}/>
      <StatCard icon="coins" label="Tổng số tiền" tone="info" loading={!rows} value={short(total)} hint={options.pending_lock ? `${options.pending_lock} đề nghị đã chi chưa khoá` : 'Theo danh sách đang xem'}/>
    </div>}

    <div role="tablist" aria-label="Yêu cầu" className="flex gap-1 overflow-x-auto border-b border-line">
      {tabs.map(([key, label, count]) => <button key={key} role="tab" type="button" aria-selected={view === key} onClick={() => { setView(key); setSelected(null); setNotice('') }}
        className={cx('relative -mb-px inline-flex h-10 shrink-0 cursor-pointer items-center gap-2 border-b-2 px-3 text-sm font-medium whitespace-nowrap transition-colors duration-150', view === key ? 'border-primary text-ink' : 'border-transparent text-ink-2 hover:text-ink')}>
        {label}{count ? <b className="grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1.5 text-[11px] font-semibold text-white tabular-nums">{count}</b> : null}</button>)}
    </div>

    {error && <Notice onClose={() => setError('')}>{error}</Notice>}
    {notice && <div role="status" className="flex animate-pop-in items-start gap-2 rounded-ctl border border-success/20 bg-success-transparent px-3.5 py-2.5 text-sm text-success">
      <span className="mt-0.5"><AppIcon name="check" size={16}/></span><span className="min-w-0 flex-1">{notice}</span>
      <button type="button" className="cursor-pointer text-[13px] font-medium underline-offset-2 hover:underline" onClick={() => setNotice('')}>Đóng</button></div>}

    {view === 'new' && <RequestForm key={draft?.parent ?? draft?.kind ?? 'blank'} options={options} initial={draft} onCancel={() => setView('list')} onCreated={item => { setView('list'); setMineOnly(options.sees_others); void loadOptions(); setSelected(item); setNotice(`${item.code} đã gửi. Đã báo cả luồng duyệt.`) }}/>}
    {view === 'rec' && <RecurringList/>}
    {view === 'sum' && <MonthTotals/>}
    {view === 'week' && <WeekSpending/>}
    {view === 'funds' && options.can_view_funds && <RequestFunds all={!!options.sees_all_funds}/>}
    {view === 'arc' && <RequestArchive/>}
    {view === 'set' && <RequestSettings canDelegate={options.can_delegate}/>}
    {listing && <div className={cx(surface, 'grid min-h-[520px] min-w-0 overflow-hidden lg:grid-cols-[minmax(0,1fr)_400px] xl:grid-cols-[minmax(0,1fr)_420px]')}>
      <div className="flex min-w-0 flex-col">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
          <strong className="text-sm font-semibold text-ink tabular-nums">{rows ? `${rows.length} yêu cầu` : 'Đang tải…'}</strong>
          {view === 'list' && options.sees_others && <div role="group" aria-label="Lọc" className="inline-flex h-8 items-center gap-0.5 rounded-ctl border border-line bg-surface-2 p-0.5">
            {[[false, 'Tất cả'], [true, 'Do tôi tạo']].map(([v, l]) => <button key={String(v)} type="button" aria-pressed={mineOnly === v} onClick={() => setMineOnly(Boolean(v))}
              className={cx('inline-flex h-full cursor-pointer items-center rounded-md! px-3 text-[13px] font-medium transition-colors', mineOnly === v ? 'bg-surface text-ink shadow-xs ring-1 ring-line' : 'text-ink-2 hover:text-ink')}>{l}</button>)}
          </div>}
        </div>
        {options.pending_lock > 0 && <p className="flex items-center gap-2 border-b border-danger/15 bg-danger-transparent px-5 py-2.5 text-[13px] font-medium text-danger"><AppIcon name="lock" size={16}/>{options.pending_lock} đề nghị thanh toán đã chi nhưng chưa khoá. Việc này tính là chưa xử lý cho tới khi bạn khoá.</p>}
        {dueToday.length > 0 && <p className={cx('flex items-center gap-2 border-b px-5 py-2.5 text-[13px] font-medium', dueToday.some(r => r.due_date! < new Date().toISOString().slice(0, 10)) ? 'border-danger/15 bg-danger-transparent text-danger' : 'border-warning/20 bg-warning-transparent text-warning')}><AppIcon name="calendar" size={16}/>{dueToday.length} yêu cầu cần xử lý hôm nay hoặc đã quá ngày</p>}
        <div className="min-h-0 flex-1 overflow-auto lg:max-h-[calc(100vh-330px)]">
          {rows ? <RequestLedger rows={rows} selected={selected?.uuid ?? null} onSelect={select}
            empty={view === 'todo' ? { title: 'Không có việc chờ bạn', text: '' } : { title: 'Chưa có yêu cầu', text: 'Bấm "Tạo yêu cầu" để gửi yêu cầu đầu tiên.' }}/>
            : <ListSkeleton/>}
        </div>
      </div>
      <RequestDrawer key={`${selected?.uuid ?? 'none'}:${selected?.version ?? 0}`} item={selected} session={session} onChanged={changed}
        onOpen={uuid => void select(uuid)} onPay={parent => { void loadOptions().then(() => { setDraft({ kind: 'payment', parent }); setView('new') }) }}
        onDeleted={code => { setSelected(null); setNotice(`${code} đã xoá.`); void loadOptions(); void loadRows() }}/>
    </div>}
  </section>
}
