import { useState } from 'react'
import { api } from '../api'
import { AppIcon } from '../components/AppIcon'
import type { ApprovalRequestDetail, Session } from '../types'
import { ApprovalChain } from './ApprovalChain'
import { FilePicker } from './FilePicker'
import { clock, due, errorText, levelLabel, money, notifyChanged, typeLine } from './format'

/** Detail panel: the request, its evidence, the approval path, and the one action the caller may take. */
export function RequestDrawer({ item, session, onChanged }: { item: ApprovalRequestDetail | null; session: Session; onChanged: (next: ApprovalRequestDetail) => void }) {
  const [note, setNote] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [needNote, setNeedNote] = useState(false)
  if (!item) return <aside className="rq-drawer"><div className="rq-empty"><strong>Chọn một yêu cầu</strong><p>Chi tiết, bằng chứng và đường duyệt hiện ở đây.</p></div></aside>

  async function run(action: () => Promise<ApprovalRequestDetail>) {
    setBusy(true)
    setError('')
    try {
      const next = await action()
      setNote('')
      setFiles([])
      setNeedNote(false)
      notifyChanged()
      onChanged(next)
    } catch (reason) {
      setError(errorText(reason))
    } finally {
      setBusy(false)
    }
  }
  const current = item
  function decide(decision: 'approve' | 'reject') {
    if (decision === 'reject' && !note.trim()) { setNeedNote(true); return }
    void run(() => api.decideApproval(current.uuid, decision, note.trim(), current.version))
  }
  function resubmit() {
    if (!note.trim()) { setNeedNote(true); return }
    const form = new FormData()
    form.append('note', note.trim())
    form.append('expected_version', String(current.version))
    files.forEach(f => form.append('files', f))
    void run(() => api.resubmitApproval(current.uuid, form))
  }
  function cancel() {
    if (!window.confirm(`Huỷ yêu cầu ${current.code}? Yêu cầu sẽ đóng lại và không trình tiếp được.`)) return
    void run(() => api.cancelApproval(current.uuid, current.version))
  }

  const d = due(item)
  const lastReject = [...item.decisions].reverse().find(x => x.action === 'reject')
  return <aside className="rq-drawer" aria-label={`Chi tiết ${item.code}`}>
    <header className="rq-band">
      <small>{item.code} · {item.status === 'in_review' ? item.step_label : item.status_label}{item.round > 1 ? ` · lần ${item.round}` : ''}</small>
      <h2>{item.title}</h2>
      {item.amount != null && <p className="rq-money">{money(item.amount)}</p>}
      <dl>
        <div><dt>Loại</dt><dd>{typeLine(item)}</dd></div>
        <div><dt>Người tạo</dt><dd>{item.requester.name} · {item.requester.code}</dd></div>
        <div><dt>Ngày cần</dt><dd>{d.text}</dd></div>
        {item.level && <div><dt>Mức độ</dt><dd>{levelLabel(item.level)}</dd></div>}
      </dl>
    </header>

    {error && <div className="alert alert--error" role="alert">{error}</div>}

    {item.can_decide && <section className="rq-decide">
      <label className={`rq-field ${needNote ? 'err' : ''}`}><span>Lý do <em>· bắt buộc khi từ chối</em></span>
        <textarea rows={2} value={note} onChange={event => { setNote(event.target.value); setNeedNote(false) }} />
        {needNote && <small className="rq-msg">Ghi lý do để người tạo biết cần bổ sung gì.</small>}</label>
      <div className="rq-two">
        <button className="primary-button" disabled={busy} onClick={() => decide('approve')}><AppIcon name="check" size={16}/>Đồng ý</button>
        <button className="rq-danger" disabled={busy} onClick={() => decide('reject')}><AppIcon name="close" size={16}/>Từ chối</button>
      </div>
    </section>}

    {!item.can_decide && item.my_decision && <section className="rq-decide"><p className="rq-locked"><AppIcon name="lock" size={16}/>Bạn đã {item.my_decision.action === 'approve' ? 'đồng ý' : 'từ chối'} lúc {clock(item.my_decision.created_at)} · lần trình {item.my_decision.round}</p></section>}
    {item.blocked_by_other_step && <section className="rq-decide"><p className="rq-flag">Bạn đã duyệt một bước khác của yêu cầu này. Người còn lại trong vị trí sẽ duyệt bước này.</p></section>}

    {item.can_resubmit && <section className="rq-decide">
      {lastReject && <p className="rq-flag bad"><AppIcon name="returned" size={16}/><span><strong>{lastReject.actor?.name}</strong> từ chối: {lastReject.note}</span></p>}
      <label className={`rq-field ${needNote ? 'err' : ''}`}><span>Bổ sung</span>
        <textarea rows={2} value={note} placeholder="Giải thích thêm hoặc nói rõ đã sửa gì" onChange={event => { setNote(event.target.value); setNeedNote(false) }} />
        {needNote && <small className="rq-msg">Ghi phần bổ sung.</small>}</label>
      <FilePicker files={files} onChange={setFiles} compact />
      <div className="rq-two">
        <button className="primary-button" disabled={busy} onClick={resubmit}><AppIcon name="upload" size={16}/>Trình lại</button>
        <button className="secondary-button" disabled={busy} onClick={cancel}>Huỷ yêu cầu</button>
      </div>
    </section>}
    {item.can_cancel && !item.can_resubmit && <section className="rq-decide rq-quiet"><button className="text-button" disabled={busy} onClick={cancel}>Huỷ yêu cầu</button></section>}

    {item.content && <section className="rq-sec"><h3>Nội dung</h3><p className="rq-pre">{item.content}</p></section>}
    <section className="rq-sec"><h3>Bằng chứng · {item.files.length}</h3>
      <ul className="rq-files">{item.files.map(f => <li key={f.uuid}><AppIcon name="paperclip" size={14}/><span>{f.name}</span><a href={f.download_url}>Tải</a></li>)}</ul>
    </section>
    <section className="rq-sec"><h3>Đường duyệt</h3><ApprovalChain item={item}/></section>
    {item.status === 'in_review' && item.next_reminder_at && <section className="rq-sec"><h3>Thông báo</h3>
      <p className="rq-muted">Đã báo cả luồng lúc gửi. Lần nhắc tới: {clock(item.next_reminder_at)} (mỗi 2 giờ làm việc).</p></section>}
    <footer className="rq-foot">Thao tác ghi theo tài khoản ERP: {session.employee_code} · {session.display_name}</footer>
  </aside>
}
