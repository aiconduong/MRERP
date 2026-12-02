import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { AppIcon } from '../components/AppIcon'
import type { ApprovalFormOptions, ApprovalKind, ApprovalRequest, ApprovalRequestDetail, Session } from '../types'
import { RequestArchive } from './RequestArchive'
import { RequestDrawer } from './RequestDrawer'
import { RequestForm } from './RequestForm'
import { RequestLedger } from './RequestLedger'
import { RequestSettings } from './RequestSettings'
import { errorText } from './format'
import './requests.css'

type View = 'todo' | 'list' | 'arc' | 'set' | 'new'

/** ADR-0093 "Yêu cầu": one ERP menu item, horizontal tabs, rules enforced by the server. */
export function RequestsWorkspace({ session, target }: { session: Session; target?: { uuid: string; revision: number } | null }) {
  const [options, setOptions] = useState<ApprovalFormOptions | null>(null)
  const [view, setView] = useState<View>('todo')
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
    setNotice(next.status === 'approved' ? `${next.code}: ${next.status_label.toLowerCase()}.` : next.status === 'refused' ? `${next.code} không được duyệt.` : next.status === 'rejected' ? `${next.code} đã trả về người tạo kèm lý do.` : next.step_key === 'buyer' && next.status === 'in_review' && next.current_step === selected?.current_step ? `${next.code}: đã cập nhật báo giá.` : next.status === 'cancelled' ? `${next.code} đã huỷ.` : `${next.code} chuyển tới ${next.step_label}${next.round > 1 ? ` (lần trình ${next.round})` : ''}. Đã báo người duyệt.`)
    void loadOptions()
    void loadRows(next.uuid)
  }

  if (error && !options) return <section className="rq"><div className="alert alert--error" role="alert">{error}<button className="secondary-button" onClick={() => void loadOptions()}>Thử lại</button></div></section>
  if (!options) return <section className="rq"><div className="phase3-loading" role="status"><span className="visually-hidden">Đang tải…</span><span/><span/><span/></div></section>

  const tabs: [View, string, number?][] = [['todo', 'Cần tôi xử lý', options.todo_count], ['list', options.sees_others ? 'Yêu cầu' : 'Yêu cầu của tôi']]
  if (options.can_view_archive) tabs.push(['arc', 'Lưu trữ'])
  if (options.can_manage_settings) tabs.push(['set', 'Cài đặt'])
  const dueToday = view === 'todo' ? (rows ?? []).filter(r => r.status === 'in_review' && r.due_date && new Date(`${r.due_date}T23:59:59`) <= new Date(new Date().setHours(23, 59, 59))) : []

  return <section className="rq">
    <header className="rq-head">
      <h1>Yêu cầu</h1>
      <button className="primary-button rq-new" onClick={() => { setDraft(null); setView('new') }} aria-label="Tạo yêu cầu"><AppIcon name="plus" size={16}/><span>Tạo yêu cầu</span></button>
    </header>
    <div className="rq-tabs" role="tablist" aria-label="Yêu cầu">
      {tabs.map(([key, label, count]) => <button key={key} role="tab" aria-selected={view === key} onClick={() => { setView(key); setSelected(null); setNotice('') }}>{label}{count ? <b>{count}</b> : null}</button>)}
    </div>
    {error && <div className="alert alert--error" role="alert">{error}</div>}
    {notice && <div className="alert alert--success" role="status">{notice}<button className="text-button" onClick={() => setNotice('')}>Đóng</button></div>}
    {view === 'new' && <RequestForm key={draft?.parent ?? draft?.kind ?? 'blank'} options={options} initial={draft} onCancel={() => setView('list')} onCreated={item => { setView('list'); setMineOnly(options.sees_others); void loadOptions(); setSelected(item); setNotice(`${item.code} đã gửi. Đã báo cả luồng duyệt.`) }}/>}
    {view === 'arc' && <RequestArchive/>}
    {view === 'set' && <RequestSettings canDelegate={options.can_delegate}/>}
    {(view === 'todo' || view === 'list') && <>
      <div className="rq-crumb"><strong>{rows ? `${rows.length} yêu cầu` : 'Đang tải…'}</strong>
        {view === 'list' && options.sees_others && <div className="rq-only" role="group" aria-label="Lọc">{[[false, 'Tất cả'], [true, 'Do tôi tạo']].map(([v, l]) => <button key={String(v)} aria-pressed={mineOnly === v} onClick={() => setMineOnly(Boolean(v))}>{l}</button>)}</div>}
      </div>
      <div className="rq-layout">
        <div className="rq-ledger">
          {options.pending_lock > 0 && <p className="rq-banner bad"><AppIcon name="lock" size={16}/>{options.pending_lock} đề nghị thanh toán đã chi nhưng chưa khoá. Việc này tính là chưa xử lý cho tới khi bạn khoá.</p>}
          {dueToday.length > 0 && <p className={`rq-banner ${dueToday.some(r => r.due_date! < new Date().toISOString().slice(0, 10)) ? 'bad' : ''}`}><AppIcon name="calendar" size={16}/>{dueToday.length} yêu cầu cần xử lý hôm nay hoặc đã quá ngày</p>}
          {rows ? <RequestLedger rows={rows} selected={selected?.uuid ?? null} onSelect={select}
            empty={view === 'todo' ? { title: 'Không có việc chờ bạn', text: 'Khi có yêu cầu tới lượt bạn duyệt, hoặc yêu cầu của bạn bị từ chối, nó sẽ hiện ở đây.' } : { title: 'Chưa có yêu cầu', text: 'Bấm "Tạo yêu cầu" để gửi yêu cầu đầu tiên.' }}/>
            : <div className="phase3-loading" role="status"><span className="visually-hidden">Đang tải…</span><span/><span/><span/></div>}
        </div>
        <RequestDrawer key={`${selected?.uuid ?? 'none'}:${selected?.version ?? 0}`} item={selected} session={session} onChanged={changed}
          onOpen={uuid => void select(uuid)} onPay={parent => { setDraft({ kind: 'payment', parent }); setView('new') }}
          onDeleted={code => { setSelected(null); setNotice(`${code} đã xoá.`); void loadOptions(); void loadRows() }}/>
      </div>
    </>}
  </section>
}
