// Tin nhắn, đợt 2 (ADR 20261226-tin-nhan-dot-2): polls, reminders, ready-made answers, saved messages, sound and video.
import { useEffect, useRef, useState } from 'react'
import { AppIcon } from '../components/AppIcon'
import { Button, EmptyState, toast } from '../ui/kit'
import { cx } from '../ui/tw'
import { INP, Modal, ModalHeader } from '../taskboard/shared'
import { Face } from './looks'
import { tb } from '../taskboard/api'
import { LABELS, chatApi, type ChatFile, type ChatMessage, type ChatPerson, type Conversation, type Found, type Poll, type Quick, type Reminder } from './api'

const fail = (e: unknown, text: string) => toast(e instanceof Error ? e.message : text, 'danger')
const small = 'grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg! border-0 bg-transparent text-ink-3 transition-colors hover:bg-surface-2 hover:text-ink focus-visible:shadow-ring focus-visible:outline-none'
const when = (iso: string) => new Date(iso).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })

/** The colour and name of my own label on a conversation. */
export function LabelTag({ label }: { label?: string }) {
  const l = LABELS.find(x => x.key === label)
  return l ? <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium" style={{ color: l.tone }}><span aria-hidden="true" className="size-1.5 rounded-full" style={{ background: l.tone }} />{l.name}</span> : null
}

// ---------------------------------------------------------------- polls
export function PollCard({ poll, onVote, onClose }: { poll: Poll; onVote: (options: number[]) => void; onClose: () => void }) {
  const most = Math.max(1, ...poll.options.map(o => o.count))
  const press = (i: number) => { const mine = poll.options.flatMap((o, k) => o.mine ? [k] : []); onVote(mine.includes(i) ? mine.filter(k => k !== i) : poll.multiple ? [...mine, i] : [i]) }
  return <div role="group" aria-label={`Bình chọn: ${poll.question}`} className="grid w-72 max-w-full gap-2 rounded-2xl border border-line bg-surface p-3 text-ink shadow-xs">
    <p className="m-0 flex items-start gap-2 text-sm font-semibold [overflow-wrap:anywhere]"><span className="mt-0.5 shrink-0 text-primary"><AppIcon name="chart" size={16} /></span>{poll.question}</p>
    <p className="m-0 text-xs text-ink-3">{poll.closed ? 'Đã khóa' : poll.multiple ? 'Chọn được nhiều' : 'Chọn một'} · {poll.voters} người đã chọn</p>
    {poll.options.map((o, i) => <button key={i} type="button" role={poll.multiple ? 'checkbox' : 'radio'} aria-checked={o.mine} disabled={poll.closed} title={o.names.join(', ')} onClick={() => press(i)}
      className={cx('relative block overflow-hidden rounded-lg! border px-3 py-2 text-left text-[13px] transition-colors focus-visible:shadow-ring focus-visible:outline-none', o.mine ? 'border-primary' : 'border-line', poll.closed ? 'cursor-default' : 'cursor-pointer hover:border-primary')}>
      <span aria-hidden="true" className={cx('absolute inset-y-0 left-0 transition-[width]', o.mine ? 'bg-primary-transparent' : 'bg-surface-2')} style={{ width: `${o.count ? Math.max(6, Math.round(o.count / most * 100)) : 0}%` }} />
      <span className="relative flex items-center justify-between gap-3"><span className="min-w-0 [overflow-wrap:anywhere]">{o.text}</span><b className="shrink-0 font-semibold tabular-nums">{o.count}</b></span></button>)}
    {poll.can_close && <button type="button" className="w-fit cursor-pointer rounded-sm! border-0 bg-transparent p-0 text-xs font-medium text-ink-3 hover:text-ink hover:underline focus-visible:shadow-ring focus-visible:outline-none" onClick={onClose}>Khóa bình chọn</button>}
  </div>
}

export function PollMaker({ c, onClose, onMade }: { c: Conversation; onClose: () => void; onMade: () => void }) {
  const [question, setQuestion] = useState(''), [options, setOptions] = useState(['', '']), [multiple, setMultiple] = useState(false), [busy, setBusy] = useState(false)
  const filled = options.map(o => o.trim()).filter(Boolean)
  async function make() { setBusy(true); try { await chatApi.poll(c.id, { question: question.trim(), options: filled, multiple }); onMade() } catch (e) { fail(e, 'Không tạo được bình chọn.'); setBusy(false) } }
  return <Modal onClose={onClose} className="max-w-md">
    <ModalHeader title="Bình chọn" onClose={onClose} />
    <div className="grid gap-2.5 px-5 py-4">
      <input autoFocus aria-label="Câu hỏi" placeholder="Câu hỏi" maxLength={200} className={INP} value={question} onChange={e => setQuestion(e.target.value)} />
      {options.map((o, i) => <span key={i} className="flex items-center gap-1.5"><input aria-label={`Lựa chọn ${i + 1}`} placeholder={`Lựa chọn ${i + 1}`} maxLength={100} className={INP} value={o} onChange={e => setOptions(all => all.map((x, k) => k === i ? e.target.value : x))} />
        {options.length > 2 && <button type="button" aria-label={`Bỏ lựa chọn ${i + 1}`} className={small} onClick={() => setOptions(all => all.filter((_, k) => k !== i))}><AppIcon name="close" size={14} /></button>}</span>)}
      {options.length < 10 && <Button size="sm" variant="ghost" icon="plus" className="w-fit" onClick={() => setOptions(all => [...all, ''])}>Thêm lựa chọn</Button>}
      <label className="flex cursor-pointer items-center gap-2 text-sm text-ink"><input type="checkbox" className="size-4 accent-[var(--color-primary)]" checked={multiple} onChange={e => setMultiple(e.target.checked)} />Chọn được nhiều</label>
    </div>
    <div className="flex justify-end border-t border-line px-5 py-3"><Button variant="primary" busy={busy} disabled={!question.trim() || filled.length < 2} onClick={make}>Gửi bình chọn</Button></div>
  </Modal>
}

// ---------------------------------------------------------------- reminders
const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
export function Reminders({ c, onClose }: { c: Conversation; onClose: () => void }) {
  const [items, setItems] = useState<Reminder[] | null>(null), [text, setText] = useState(''), [at, setAt] = useState(() => localInput(new Date(Date.now() + 3600000))), [busy, setBusy] = useState(false)
  useEffect(() => { chatApi.reminders(c.id).then(setItems).catch(e => { fail(e, 'Không đọc được nhắc hẹn.'); setItems([]) }) }, [c.id])
  async function add() { setBusy(true); try { setItems(await chatApi.remind(c.id, { text: text.trim(), at: new Date(at).toISOString() })); setText(''); toast('Đã đặt nhắc hẹn') } catch (e) { fail(e, 'Không đặt được nhắc hẹn.') } setBusy(false) }
  return <Modal onClose={onClose} className="max-w-md">
    <ModalHeader title="Nhắc hẹn" subtitle={c.name} onClose={onClose} />
    <div className="grid gap-2.5 px-5 pt-4">
      <input autoFocus aria-label="Nội dung nhắc" placeholder="Nhắc việc gì" maxLength={200} className={INP} value={text} onChange={e => setText(e.target.value)} />
      <span className="flex items-center gap-2"><input type="datetime-local" aria-label="Giờ nhắc" className={INP} value={at} min={localInput(new Date())} onChange={e => setAt(e.target.value)} /><Button variant="primary" busy={busy} disabled={!text.trim() || !at} onClick={add}>Đặt</Button></span>
    </div>
    <ul className="m-0 min-h-24 list-none overflow-y-auto p-3 px-5">{!items ? null : !items.length ? <li className="py-4 text-center text-[13px] text-ink-3">Chưa có nhắc hẹn nào đang chờ</li> : items.map(r => <li key={r.id} className="flex items-center gap-2.5 border-b border-line py-2 last:border-b-0">
      <span className="shrink-0 text-primary"><AppIcon name="clock" size={16} /></span><span className="grid min-w-0 flex-1"><b className="truncate text-sm font-medium text-ink">{r.text}</b><small className="text-xs text-ink-3 tabular-nums">{when(r.at)} · {r.by}</small></span>
      {r.mine && <button type="button" aria-label={`Bỏ nhắc ${r.text}`} title="Bỏ" className={small} onClick={() => chatApi.remind(c.id, { remove: r.id }).then(setItems).catch(e => fail(e, 'Không bỏ được.'))}><AppIcon name="trash" size={15} /></button>}</li>)}</ul>
  </Modal>
}

// ---------------------------------------------------------------- ready-made answers
/** What "/" at the start of the box offers; '' when the text is not asking. */
export const quickAsk = (text: string) => /^\/[^\s/]{0,20}$/.test(text) ? text.slice(1).toLowerCase() : null
export function QuickManager({ items, onChange, onClose }: { items: Quick[]; onChange: (all: Quick[]) => void; onClose: () => void }) {
  const [edit, setEdit] = useState<{ id?: number; shortcut: string; text: string } | null>(items.length ? null : { shortcut: '', text: '' }), [busy, setBusy] = useState(false)
  async function save() { if (!edit) return; setBusy(true); try { onChange(await chatApi.quickWrite({ id: edit.id, shortcut: edit.shortcut.trim(), text: edit.text.trim() })); setEdit(null) } catch (e) { fail(e, 'Không lưu được.') } setBusy(false) }
  return <Modal onClose={onClose} className="max-w-md">
    <ModalHeader title="Tin nhắn nhanh" subtitle="Gõ / trong ô soạn tin để chọn" onClose={onClose} />
    {edit ? <div className="grid gap-2.5 px-5 py-4">
      <span className="flex items-center gap-1.5 text-sm text-ink-3">/<input autoFocus aria-label="Từ gõ tắt" placeholder="chao" maxLength={20} className={INP} value={edit.shortcut} onChange={e => setEdit({ ...edit, shortcut: e.target.value.replace(/[\s/]/g, '') })} /></span>
      <textarea aria-label="Nội dung" placeholder="Nội dung sẽ gửi" rows={4} maxLength={1000} className={cx(INP, 'resize-none')} value={edit.text} onChange={e => setEdit({ ...edit, text: e.target.value })} />
      <span className="flex justify-end gap-2">{items.length > 0 && <Button variant="ghost" onClick={() => setEdit(null)}>Hủy</Button>}<Button variant="primary" busy={busy} disabled={!edit.shortcut.trim() || !edit.text.trim()} onClick={save}>Lưu</Button></span>
    </div> : <>
      <ul className="m-0 max-h-[50dvh] list-none overflow-y-auto p-3 px-5">{items.map(q => <li key={q.id} className="flex items-center gap-2 border-b border-line py-2 last:border-b-0"><span className="grid min-w-0 flex-1"><b className="text-sm font-semibold text-primary">/{q.shortcut}</b><small className="truncate text-[13px] text-ink-2">{q.text}</small></span>
        <button type="button" aria-label={`Sửa /${q.shortcut}`} title="Sửa" className={small} onClick={() => setEdit({ id: q.id, shortcut: q.shortcut, text: q.text })}><AppIcon name="edit" size={15} /></button>
        <button type="button" aria-label={`Xóa /${q.shortcut}`} title="Xóa" className={small} onClick={() => chatApi.quickWrite({ id: q.id, remove: true }).then(onChange).catch(e => fail(e, 'Không xóa được.'))}><AppIcon name="trash" size={15} /></button></li>)}</ul>
      <div className="flex justify-end border-t border-line px-5 py-3"><Button variant="primary" icon="plus" onClick={() => setEdit({ shortcut: '', text: '' })}>Thêm</Button></div></>}
  </Modal>
}

// ---------------------------------------------------------------- saved messages
export function SavedList({ list, onJump, onClose }: { list: Conversation[]; onJump: (f: Found) => void; onClose: () => void }) {
  const [items, setItems] = useState<Found[] | null>(null)
  useEffect(() => { chatApi.saved().then(r => setItems(r.items ?? [])).catch(e => { fail(e, 'Không đọc được tin đã lưu.'); setItems([]) }) }, [])
  return <Modal onClose={onClose} className="max-w-md">
    <ModalHeader title="Tin đã lưu" onClose={onClose} />
    <ul className="m-0 min-h-40 max-h-[60dvh] list-none overflow-y-auto p-2 px-3">{!items ? null : !items.length ? <li><EmptyState icon="bookmark" title="Chưa lưu tin nào" /></li> : items.map(f => { const c = list.find(x => x.id === f.conversation)
      return c && <li key={f.id}><button type="button" aria-label={`Tới tin đã lưu của ${f.name} trong ${c.name}`} onClick={() => onJump(f)} className="flex w-full cursor-pointer items-center gap-3 rounded-lg! border-0 bg-transparent px-2 py-2 text-left transition-colors hover:bg-surface-2 focus-visible:shadow-ring focus-visible:outline-none">
        <Face c={c} size={36} /><span className="grid min-w-0 flex-1 gap-0.5"><span className="flex items-baseline justify-between gap-2"><b className="truncate text-sm font-medium text-ink">{c.name}</b><time className="shrink-0 text-[11.5px] text-ink-3 tabular-nums">{when(f.at)}</time></span>
          <span className="truncate text-[13px] text-ink-3">{f.name}: {f.text}</span></span></button></li> })}</ul>
  </Modal>
}

// ---------------------------------------------------------------- sound and video
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
function Voice({ file, mine }: { file: ChatFile; mine: boolean }) {
  const audio = useRef<HTMLAudioElement>(null), [on, setOn] = useState(false), [at, setAt] = useState(0), [length, setLength] = useState(0)
  const share = length ? Math.min(1, at / length) : 0
  return <span className={cx('flex w-56 max-w-full items-center gap-2.5 rounded-2xl px-2.5 py-2', mine ? 'bg-[var(--chat-tone)] text-white' : 'border border-line bg-surface text-ink')}>
    <audio ref={audio} src={file.url} preload="metadata" onPlay={() => setOn(true)} onPause={() => setOn(false)} onEnded={() => { setOn(false); setAt(0) }} onTimeUpdate={e => setAt(e.currentTarget.currentTime)} onLoadedMetadata={e => { if (Number.isFinite(e.currentTarget.duration)) setLength(e.currentTarget.duration) }} onDurationChange={e => { if (Number.isFinite(e.currentTarget.duration)) setLength(e.currentTarget.duration) }} />
    <button type="button" aria-label={on ? 'Dừng tin thoại' : 'Nghe tin thoại'} onClick={() => { const a = audio.current; if (!a) return; if (a.paused) void a.play().catch(() => toast('Không phát được tin thoại này.', 'danger')); else a.pause() }}
      className={cx('grid size-8 shrink-0 cursor-pointer place-items-center rounded-full! border-0 focus-visible:shadow-ring focus-visible:outline-none', mine ? 'bg-white/20 text-white' : 'bg-primary-transparent text-primary')}>{on ? <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><rect x="1.5" y="1" width="3" height="10" rx="1" /><rect x="7.5" y="1" width="3" height="10" rx="1" /></svg> : <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><path d="M2.5 1.2v9.6L11 6z" /></svg>}</button>
    <span aria-hidden="true" className={cx('relative h-1 min-w-0 flex-1 overflow-hidden rounded-full', mine ? 'bg-white/30' : 'bg-line')}><span className={cx('absolute inset-y-0 left-0 rounded-full', mine ? 'bg-white' : 'bg-primary')} style={{ width: `${share * 100}%` }} /></span>
    <span className="shrink-0 text-xs tabular-nums opacity-85">{mmss(on || at ? at : length)}</span>
  </span>
}
/** Sound plays in place; a video shows its first frame and plays in place too. */
export function Media({ files, mine }: { files: ChatFile[]; mine: boolean }) {
  const shown = files.filter(f => (f.kind === 'audio' || f.kind === 'video') && !f.expired)
  if (!shown.length) return null
  return <>{shown.map(f => f.kind === 'audio' ? <Voice key={f.url} file={f} mine={mine} /> : <video key={f.url} src={f.url} controls playsInline preload="metadata" aria-label={`Video ${f.name}`} className="block max-h-80 w-80 max-w-full rounded-2xl bg-black" />)}</>
}

/** Records from the microphone while the bar is up; "Gửi" hands the sound over as a file. */
export function VoiceBar({ onSend, onClose }: { onSend: (file: File) => Promise<void> | void; onClose: () => void }) {
  const [seconds, setSeconds] = useState(0), [state, setState] = useState<'asking' | 'on' | 'sending'>('asking')
  const taker = useRef<MediaRecorder | null>(null), parts = useRef<Blob[]>([]), keep = useRef(false), done = useRef(onSend), shut = useRef(onClose)
  useEffect(() => { done.current = onSend; shut.current = onClose })
  useEffect(() => {
    let stream: MediaStream | null = null, gone = false, timer = 0
    navigator.mediaDevices.getUserMedia({ audio: true }).then(got => {
      stream = got; if (gone) { got.getTracks().forEach(t => t.stop()); return }
      const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find(t => MediaRecorder.isTypeSupported(t)), rec = new MediaRecorder(got, type ? { mimeType: type } : undefined)
      taker.current = rec; parts.current = []
      rec.ondataavailable = e => { if (e.data.size) parts.current.push(e.data) }
      rec.onstop = () => {
        got.getTracks().forEach(t => t.stop())
        if (!keep.current) return
        const kind = (rec.mimeType || type || 'audio/webm').split(';')[0], file = new File(parts.current, `tin-thoai.${kind.includes('mp4') ? 'm4a' : 'webm'}`, { type: kind })
        void Promise.resolve(done.current(file)).finally(() => shut.current())
      }
      rec.start(); setState('on'); const from = Date.now()
      timer = window.setInterval(() => { const s = (Date.now() - from) / 1000; setSeconds(s); if (s >= 300) { keep.current = true; setState('sending'); rec.stop() } }, 250) // five minutes at most
    }).catch(() => { toast('Chưa cho phép dùng micro. Hãy cho phép trong trình duyệt rồi thử lại.', 'danger'); shut.current() })
    return () => { gone = true; window.clearInterval(timer); if (taker.current?.state === 'recording') taker.current.stop(); else stream?.getTracks().forEach(t => t.stop()) }
  }, [])
  const stop = (send: boolean) => { keep.current = send; if (send) setState('sending'); if (taker.current?.state === 'recording') taker.current.stop(); if (!send) onClose() }
  return <div role="group" aria-label="Ghi tin thoại" className="flex items-center gap-2">
    <button type="button" aria-label="Hủy tin thoại" title="Hủy" className={cx(small, 'size-9')} onClick={() => stop(false)}><AppIcon name="trash" size={18} /></button>
    <span className="flex h-9 min-w-0 flex-1 items-center gap-2.5 rounded-2xl bg-primary-transparent px-3 text-sm font-medium text-primary"><span aria-hidden="true" className={cx('size-2 rounded-full bg-danger', state === 'on' && 'animate-pulse')} />{state === 'asking' ? 'Đang mở micro…' : state === 'sending' ? 'Đang gửi…' : 'Đang ghi'}<span className="ml-auto tabular-nums">{mmss(seconds)}</span></span>
    <Button variant="primary" icon="send" square aria-label="Gửi tin thoại" busy={state === 'sending'} disabled={state !== 'on' || seconds < 0.6} onClick={() => stop(true)} />
  </div>
}

// ---------------------------------------------------------------- đợt 3: today's state, a message made into a Task
/** "Nghỉ hôm nay" / "Làm remote hôm nay", from the approved requests in Nghỉ phép. */
export const awayText = (p?: ChatPerson | null) => p?.away === 'leave' ? 'Nghỉ hôm nay' : p?.away === 'remote' ? 'Làm remote hôm nay' : ''
export function AwayTag({ p }: { p?: ChatPerson | null }) {
  const text = awayText(p)
  return text ? <span className={cx('inline-flex shrink-0 items-center rounded-full px-1.5 py-px text-[10.5px] font-semibold', p?.away === 'leave' ? 'bg-[#FEF0C7] text-[#93370D]' : 'bg-[#D1E9FF] text-[#175CD3]')}>{p?.away === 'leave' ? 'Nghỉ' : 'Remote'}</span> : null
}

/** A message becomes a Task of mine in Quản lý Task; the conversation gets a line saying so. */
export function TaskFromMessage({ c, m, onClose, onMade }: { c: Conversation; m: ChatMessage; onClose: () => void; onMade: (title: string) => void }) {
  const [title, setTitle] = useState(() => (m.text.split('\n').find(line => line.trim()) ?? '').trim().slice(0, 200)), [due, setDue] = useState(''), [busy, setBusy] = useState(false)
  async function make() {
    setBusy(true)
    try {
      await tb.createTask({ title: title.trim(), description: `Từ tin nhắn của ${m.mine ? 'tôi' : m.sender.name} trong "${c.name}":\n${m.text}`, priority: 'normal', due_date: due || null, group_id: null, type_id: null })
      onMade(title.trim())
    } catch (e) { fail(e, 'Không tạo được Task.'); setBusy(false) }
  }
  return <Modal onClose={onClose} className="max-w-md">
    <ModalHeader title="Tạo Task từ tin nhắn" onClose={onClose} />
    <div className="grid gap-2.5 px-5 py-4">
      <p className="m-0 max-h-24 overflow-y-auto rounded-lg bg-surface-2 px-3 py-2 text-[13px] whitespace-pre-wrap text-ink-2 [overflow-wrap:anywhere]"><b className="font-semibold text-ink">{m.mine ? 'Bạn' : m.sender.name}</b> {m.text}</p>
      <input autoFocus aria-label="Tên Task" placeholder="Tên Task" maxLength={300} className={INP} value={title} onChange={e => setTitle(e.target.value)} />
      <label className="grid gap-1 text-xs font-medium text-ink-3">Hạn (không bắt buộc)<input type="date" aria-label="Hạn" className={INP} value={due} onChange={e => setDue(e.target.value)} /></label>
    </div>
    <div className="flex justify-end border-t border-line px-5 py-3"><Button variant="primary" busy={busy} disabled={!title.trim()} onClick={make}>Tạo Task</Button></div>
  </Modal>
}
