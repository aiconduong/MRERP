// Tin tự hủy và story (ADR 20261226-tin-tu-huy-va-story).
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppIcon } from '../components/AppIcon'
import { Avatar, Button, toast } from '../ui/kit'
import { cx } from '../ui/tw'
import { Modal, ModalHeader } from '../taskboard/shared'
import { initials } from './looks'
import { STORY_COLORS, VANISH, chatApi, type Conversation, type StoryPerson } from './api'

const fail = (e: unknown, text: string) => toast(e instanceof Error ? e.message : text, 'danger')
export const vanishText = (seconds?: number) => { const found = VANISH.find(v => v[0] === seconds); return seconds && found ? `Tin tự hủy sau ${found[1]}` : '' }
const ago = (iso: string) => { const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000)); return min < 1 ? 'Vừa xong' : min < 60 ? `${min} phút trước` : `${Math.floor(min / 60)} giờ trước` }
const tone = (color: string) => STORY_COLORS.find(c => c[0] === color)?.[1] ?? STORY_COLORS[0][1]

// ---------------------------------------------------------------- tin tự hủy
export function VanishPicker({ c, onClose, onDone }: { c: Conversation; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState<number | null>(null)
  const set = (seconds: number) => { setBusy(seconds); chatApi.vanish(c.id, seconds).then(onDone).catch(e => { fail(e, 'Không đổi được.'); setBusy(null) }) }
  return <Modal onClose={onClose} className="max-w-sm">
    <ModalHeader title="Tin tự hủy" onClose={onClose} />
    <div role="radiogroup" aria-label="Tin mới tự mất sau" className="grid gap-1.5 px-5 py-4">
      <p className="m-0 mb-1 text-[13px] text-ink-3">Tin mới tự mất với mọi người sau</p>
      {VANISH.map(([seconds, name]) => <button key={seconds} type="button" role="radio" aria-checked={(c.vanish ?? 0) === seconds} disabled={busy !== null} onClick={() => set(seconds)}
        className={cx('flex h-10 cursor-pointer items-center justify-between rounded-lg! border px-3 text-sm font-medium transition-colors', (c.vanish ?? 0) === seconds ? 'border-primary bg-primary-transparent text-primary' : 'border-line bg-surface text-ink hover:bg-surface-2')}>{name}{(c.vanish ?? 0) === seconds && <AppIcon name="check" size={16} />}</button>)}
    </div>
  </Modal>
}

// ---------------------------------------------------------------- story
function Maker({ onClose, onMade }: { onClose: () => void; onMade: (all: StoryPerson[]) => void }) {
  const [text, setText] = useState(''), [color, setColor] = useState(STORY_COLORS[0][0]), [picture, setPicture] = useState<File | null>(null), [busy, setBusy] = useState(false)
  const [shown, setShown] = useState(''), input = useRef<HTMLInputElement>(null)
  useEffect(() => { if (!picture) { setShown(''); return } const url = URL.createObjectURL(picture); setShown(url); return () => URL.revokeObjectURL(url) }, [picture])
  const post = () => { setBusy(true); chatApi.story(text.trim(), color, picture).then(onMade).catch(e => { fail(e, 'Không đăng được story.'); setBusy(false) }) }
  return <Modal onClose={onClose} className="max-w-sm">
    <ModalHeader title="Tạo story" onClose={onClose} />
    <div className="grid gap-3 px-5 py-4">
      <div className="relative grid aspect-[4/5] place-items-center overflow-hidden rounded-xl" style={{ background: tone(color) }}>
        {shown && <img src={shown} alt="" className="absolute inset-0 size-full object-cover" />}
        <textarea aria-label="Nội dung story" placeholder="Bạn đang nghĩ gì?" maxLength={300} value={text} onChange={e => setText(e.target.value)}
          className={cx('relative z-10 max-h-full w-full resize-none border-0 bg-transparent px-5 text-center text-xl font-semibold text-white outline-none placeholder:text-white/70', shown && '[text-shadow:0_1px_6px_rgb(0_0_0/0.7)]')} rows={4} />
      </div>
      <div className="flex items-center justify-between gap-2">
        <span role="radiogroup" aria-label="Màu nền" className="flex gap-1.5">{STORY_COLORS.map(([key, hex]) => <button key={key} type="button" role="radio" aria-checked={color === key} aria-label={`Màu ${key}`} onClick={() => setColor(key)}
          className={cx('size-6 cursor-pointer rounded-full! border-2', color === key ? 'border-ink' : 'border-transparent')} style={{ background: hex }} />)}</span>
        <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" hidden aria-label="Ảnh story" onChange={e => { setPicture(e.target.files?.[0] ?? null); e.target.value = '' }} />
        {picture ? <Button size="sm" variant="ghost" onClick={() => setPicture(null)}>Bỏ ảnh</Button> : <Button size="sm" variant="ghost" icon="image" onClick={() => input.current?.click()}>Thêm ảnh</Button>}
      </div>
    </div>
    <div className="flex items-center justify-between border-t border-line px-5 py-3"><small className="text-xs text-ink-3">Hiện 24 giờ · cả công ty thấy</small><Button variant="primary" busy={busy} disabled={!text.trim() && !picture} onClick={post}>Đăng</Button></div>
  </Modal>
}

const LOOK_MS = 6000
function Viewer({ people, start, onClose, onChange }: { people: StoryPerson[]; start: number; onClose: () => void; onChange: (all: StoryPerson[]) => void }) {
  const [at, setAt] = useState({ p: start, i: Math.max(0, people[start].items.findIndex(s => !s.seen)) }), [who, setWho] = useState(false)
  const person = people[at.p], story = person?.items[at.i]
  const step = useCallback((by: number) => setAt(now => {
    const p = people[now.p]; if (!p) return now
    if (by > 0) { if (now.i + 1 < p.items.length) return { p: now.p, i: now.i + 1 }; if (now.p + 1 < people.length) return { p: now.p + 1, i: 0 }; queueMicrotask(onClose); return now }
    if (now.i > 0) return { p: now.p, i: now.i - 1 }; if (now.p > 0) return { p: now.p - 1, i: people[now.p - 1].items.length - 1 }; return now
  }), [people, onClose])
  useEffect(() => { if (story && !story.seen) void chatApi.storySeen(story.id).catch(() => undefined) }, [story])
  useEffect(() => { if (who) return; const t = window.setTimeout(() => step(1), LOOK_MS); return () => window.clearTimeout(t) }, [at, who, step])
  useEffect(() => { const key = (e: KeyboardEvent) => { if (e.key === 'ArrowRight') step(1); if (e.key === 'ArrowLeft') step(-1) }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key) }, [step])
  if (!person || !story) return null
  const remove = () => chatApi.storyRemove(story.id).then(all => { toast('Đã gỡ story'); onChange(all); onClose() }).catch(e => fail(e, 'Không gỡ được.'))
  return <Modal onClose={onClose} className="max-w-sm overflow-hidden p-0!">
    <div role="group" aria-label={`Story của ${person.mine ? 'bạn' : person.name}`} className="relative grid aspect-[9/16] max-h-[82vh] w-full place-items-center overflow-hidden text-white" style={{ background: tone(story.color) }}>
      {story.image && <img src={story.image} alt="" className="absolute inset-0 size-full object-cover" />}
      <div className="absolute inset-x-0 top-0 z-20 grid gap-2 bg-linear-to-b from-black/45 to-transparent p-3">
        <div className="flex gap-1">{person.items.map((s, i) => <span key={s.id} className="h-0.5 flex-1 overflow-hidden rounded-full bg-white/35"><span key={`${at.p}-${at.i}`} className={cx('block h-full bg-white', i < at.i ? 'w-full' : i === at.i ? (who ? 'w-1/2' : 'w-full origin-left animate-[story_6s_linear]') : 'w-0')} /></span>)}</div>
        <div className="flex items-center gap-2"><Avatar name={initials(person.name)} seed={person.code} size={32} /><span className="grid min-w-0 flex-1 leading-tight"><b className="truncate text-sm font-semibold">{person.mine ? 'Story của bạn' : person.name}</b><small className="text-xs text-white/80">{ago(story.at)}</small></span>
          <button type="button" aria-label="Đóng story" className="grid size-8 cursor-pointer place-items-center rounded-full! border-0 bg-black/25 text-white hover:bg-black/40" onClick={onClose}><AppIcon name="close" size={16} /></button></div>
      </div>
      <button type="button" aria-label="Story trước" className="absolute inset-y-0 left-0 z-10 w-1/3 cursor-pointer border-0 bg-transparent" onClick={() => step(-1)} />
      <button type="button" aria-label="Story sau" className="absolute inset-y-0 right-0 z-10 w-2/3 cursor-pointer border-0 bg-transparent" onClick={() => step(1)} />
      {story.text && <p className={cx('relative m-0 max-h-[60%] overflow-hidden px-6 text-center text-xl font-semibold whitespace-pre-wrap [overflow-wrap:anywhere]', story.image && '[text-shadow:0_1px_6px_rgb(0_0_0/0.7)]')}>{story.text}</p>}
      {person.mine && <div className="absolute inset-x-0 bottom-0 z-20 grid gap-1.5 bg-linear-to-t from-black/55 to-transparent p-3">
        {who && <ul className="m-0 max-h-32 list-none overflow-y-auto rounded-lg bg-black/45 p-2 text-[13px]">{story.viewers.length ? story.viewers.map(n => <li key={n}>{n}</li>) : <li>Chưa ai xem</li>}</ul>}
        <div className="flex items-center justify-between"><button type="button" aria-expanded={who} className="cursor-pointer rounded-full! border-0 bg-black/30 px-3 py-1.5 text-[13px] font-medium text-white hover:bg-black/45" onClick={() => setWho(!who)}>{story.views ?? 0} người đã xem</button>
          <button type="button" className="cursor-pointer rounded-full! border-0 bg-black/30 px-3 py-1.5 text-[13px] font-medium text-white hover:bg-black/45" onClick={remove}>Gỡ story</button></div>
      </div>}
    </div>
    <style>{'@keyframes story{from{transform:scaleX(0)}to{transform:scaleX(1)}}'}</style>
  </Modal>
}

/** The row above the conversations: mine first, then who has something new. */
export function Stories() {
  const [people, setPeople] = useState<StoryPerson[] | null>(null), [making, setMaking] = useState(false), [looking, setLooking] = useState<number | null>(null)
  const load = useCallback(() => chatApi.stories().then(all => setPeople(Array.isArray(all) ? all : [])).catch(() => setPeople(p => p ?? [])), [])
  useEffect(() => { void load(); const t = window.setInterval(load, 60_000); return () => window.clearInterval(t) }, [load])
  if (!people) return null
  const mine = people.some(p => p.mine)
  const ring = (p: StoryPerson) => p.mine || p.seen ? 'ring-line-2' : 'ring-primary'
  return <>
    <div role="group" aria-label="Story" className="flex gap-3 overflow-x-auto px-4 pb-3">
      {!mine && <button type="button" aria-label="Tạo story" className="grid w-14 shrink-0 cursor-pointer justify-items-center gap-1 border-0 bg-transparent p-0 text-[11px] text-ink-2" onClick={() => setMaking(true)}>
        <span className="grid size-12 place-items-center rounded-full border border-dashed border-line-2 bg-surface-2 text-ink-2"><AppIcon name="plus" size={18} /></span><span className="w-full truncate text-center">Tạo story</span></button>}
      {people.map((p, i) => <span key={p.code} className="relative grid w-14 shrink-0 justify-items-center gap-1 text-[11px] text-ink-2">
        <button type="button" aria-label={`Xem story của ${p.mine ? 'bạn' : p.name}`} className={cx('cursor-pointer rounded-full! border-0 bg-transparent p-0.5 ring-2', ring(p))} onClick={() => setLooking(i)}><Avatar name={initials(p.name)} seed={p.code} size={44} /></button>
        {p.mine && <button type="button" aria-label="Thêm story" className="absolute top-8 right-0 grid size-5 cursor-pointer place-items-center rounded-full! border-2 border-surface bg-primary p-0 text-white" onClick={() => setMaking(true)}><AppIcon name="plus" size={11} /></button>}
        <span className="w-full truncate text-center">{p.mine ? 'Bạn' : p.name.split(' ').at(-1)}</span></span>)}
    </div>
    {making && <Maker onClose={() => setMaking(false)} onMade={all => { setPeople(all); setMaking(false); toast('Đã đăng story') }} />}
    {looking !== null && people[looking] && <Viewer people={people} start={looking} onClose={() => { setLooking(null); void load() }} onChange={setPeople} />}
  </>
}
