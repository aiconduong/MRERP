// ADR-0199: name, picture, looks, people of a conversation, and the ways out of it.
import { useEffect, useRef, useState } from 'react'
import { AppIcon } from '../components/AppIcon'
import { Avatar, Button, Segmented, Skeleton, toast } from '../ui/kit'
import { cx } from '../ui/tw'
import { INP, Modal, ModalHeader, useConfirm } from '../taskboard/shared'
import { chatApi, squareLogo, type ChatMember, type Conversation, type Look } from './api'
import { COLORS, CHOICES, FONTS, Face, initials, lookStyle } from './looks'
import { PeoplePicker } from './PeoplePicker'

type Tab = 'general' | 'look' | 'members'
const fail = (e: unknown, text: string) => toast(e instanceof Error ? e.message : text, 'danger')
const row = 'flex w-full cursor-pointer items-center gap-3 rounded-lg! border-0 bg-transparent px-3 py-2.5 text-left text-sm font-medium transition-colors hover:bg-surface-2 focus-visible:shadow-ring focus-visible:outline-none'

/** `onChanged`: something is different, read it again. `onGone`: this conversation is no longer mine to see. */
export function ConversationSettings({ c, me, onOpenWall, onClose, onChanged, onCleared, onGone }: { c: Conversation; me: string; onOpenWall?: (code: string) => void; onClose: () => void; onChanged: () => void; onCleared: () => void; onGone: () => void }) {
  const [tab, setTab] = useState<Tab>('general')
  const [name, setName] = useState(c.name)
  const [who, setWho] = useState('') // the member whose menu is open
  const [nick, setNick] = useState<string | null>(null) // the nickname being typed for that member
  const [look, setLook] = useState<Look>({ color: c.color, wallpaper: c.wallpaper, font: c.font })
  const [members, setMembers] = useState<ChatMember[] | null>(null)
  const [adding, setAdding] = useState<string[] | null>(null)
  const [busy, setBusy] = useState('')
  const [confirm, confirmDialog] = useConfirm()
  const picker = useRef<HTMLInputElement>(null)
  const grouped = c.kind !== 'direct', picked = members?.find(p => p.code === who)
  useEffect(() => { if (grouped || c.can_nick) chatApi.members(c.id).then(setMembers).catch(() => setMembers([])) }, [c.id, grouped, c.can_nick])
  const tabs: [Tab, string][] = [['general', 'Chung'], ...(c.can_style ? [['look', 'Giao diện'] as [Tab, string]] : []), ...(grouped ? [['members', `Thành viên ${c.members_count}`] as [Tab, string]] : c.can_nick ? [['members', 'Biệt danh'] as [Tab, string]] : [])]
  const restyled = look.color !== c.color || look.wallpaper !== c.wallpaper || look.font !== c.font

  async function run(key: string, work: () => Promise<unknown>, done: string, otherwise: string) {
    setBusy(key)
    try { await work(); if (done) toast(done); return true } catch (e) { fail(e, otherwise); return false } finally { setBusy('') }
  }
  const saveName = async () => { if (await run('name', () => chatApi.settings(c.id, { name: name.trim() }), 'Đã đổi tên nhóm', 'Không đổi được tên.')) onChanged() }
  const saveLook = async () => { if (await run('look', () => chatApi.settings(c.id, look), 'Đã đổi giao diện', 'Không đổi được giao diện.')) onChanged() }
  async function changeLogo(file?: File) {
    if (picker.current) picker.current.value = ''
    if (file && await run('logo', async () => chatApi.logo(c.id, await squareLogo(file).catch(() => { throw new Error('Không đọc được ảnh này.') })), 'Đã đổi ảnh nhóm', 'Không đổi được ảnh.')) onChanged()
  }
  const dropLogo = async () => { if (await run('logo', () => chatApi.settings(c.id, { remove_logo: true }), 'Đã gỡ ảnh nhóm', 'Không gỡ được ảnh.')) onChanged() }
  async function add() {
    if (!adding?.length) return
    if (await run('add', () => chatApi.addMembers(c.id, adding).then(setMembers), `Đã thêm ${adding.length} người`, 'Không thêm được.')) { setAdding(null); onChanged() }
  }
  async function remove(p: ChatMember) {
    setWho('')
    if (await confirm(`Mời ${p.name} ra khỏi nhóm?`, { confirmLabel: 'Mời ra', danger: true }) && await run(p.code, () => chatApi.removeMember(c.id, p.code).then(setMembers), '', 'Không mời ra được.')) onChanged()
  }
  async function rename(p: ChatMember) {
    const value = (nick ?? '').trim()
    if (await run(p.code, () => chatApi.nickname(c.id, p.code, value).then(setMembers), value ? 'Đã đặt biệt danh' : 'Đã xóa biệt danh', 'Không đặt được biệt danh.')) { setNick(null); setWho(''); onChanged() }
  }
  async function appoint(p: ChatMember, manager: boolean) {
    setWho('')
    if (await run(p.code, () => chatApi.setManager(c.id, p.code, manager).then(setMembers), manager ? `${p.name} đã là quản lý nhóm` : 'Đã gỡ quyền quản lý', 'Không đổi được quyền.')) onChanged()
  }
  async function clear() {
    if (await confirm('Xóa toàn bộ tin nhắn cũ ở phía bạn? Người khác vẫn thấy. Không khôi phục được.', { confirmLabel: 'Xóa lịch sử', danger: true }) && await run('clear', () => chatApi.clear(c.id), 'Đã xóa lịch sử ở phía bạn', 'Không xóa được.')) onCleared()
  }
  async function leave() {
    if (await confirm(c.can_manage && c.members_count > 1 ? 'Rời nhóm? Nếu nhóm không còn quản lý, người vào nhóm sớm nhất sẽ thay bạn.' : 'Rời nhóm này?', { confirmLabel: 'Rời nhóm', danger: true }) && await run('leave', () => chatApi.leave(c.id), 'Đã rời nhóm', 'Không rời được nhóm.')) onGone()
  }
  async function disband() {
    if (await confirm(`Giải tán "${c.name}"? Toàn bộ tin nhắn và tệp bị xóa với mọi người, không khôi phục được.`, { confirmLabel: 'Giải tán nhóm', danger: true }) && await run('disband', () => chatApi.disband(c.id), 'Đã giải tán nhóm', 'Không giải tán được.')) onGone()
  }

  if (adding) return <Modal onClose={() => setAdding(null)} className="max-w-md">
    <ModalHeader title="Thêm người vào nhóm" subtitle={c.name} onClose={() => setAdding(null)} />
    <PeoplePicker picked={adding} onChange={setAdding} without={members?.map(m => m.code)} />
    <div className="flex items-center justify-between gap-3 border-t border-line px-5 py-3"><span className="text-[13px] text-ink-3 tabular-nums">{adding.length > 0 && `Đã chọn ${adding.length}`}</span><Button variant="primary" icon="plus" busy={busy === 'add'} disabled={!adding.length} onClick={add}>Thêm vào nhóm</Button></div>
  </Modal>
  return <><Modal onClose={onClose} className="max-w-md">
    <ModalHeader title={c.kind === 'direct' ? 'Cài đặt trò chuyện' : 'Cài đặt nhóm'} subtitle={c.name} onClose={onClose} />
    {tabs.length > 1 && <div className="px-5 pt-4"><Segmented label="Mục cài đặt" value={tab} options={tabs} onChange={setTab} /></div>}
    <div className="min-h-0 overflow-y-auto">
      {tab === 'general' && <>
        <div className="flex items-center gap-4 px-5 py-4">
          <Face c={c} size={64} />
          {c.can_edit ? <div className="flex flex-wrap gap-2"><input ref={picker} type="file" aria-label="Chọn ảnh nhóm" accept="image/png,image/jpeg,image/webp" className="visually-hidden" onChange={e => changeLogo(e.target.files?.[0])} />
            <Button size="sm" icon="edit" busy={busy === 'logo'} onClick={() => picker.current?.click()}>Đổi ảnh</Button>{c.logo && <Button size="sm" variant="ghost" onClick={dropLogo}>Gỡ ảnh</Button>}</div>
            : <span className="grid min-w-0"><b className="truncate text-[15px] font-semibold text-ink">{c.name}</b><small className="text-xs text-ink-3">{c.kind === 'direct' ? c.peer?.title : 'Tên và thành viên theo ERP'}</small></span>}
        </div>
        {c.can_edit && <form className="flex gap-2 px-5 pb-4" onSubmit={e => { e.preventDefault(); void saveName() }}><input aria-label="Tên nhóm" maxLength={60} placeholder={c.team_name} className={INP} value={name} onChange={e => setName(e.target.value)} /><Button type="submit" variant="primary" busy={busy === 'name'} disabled={(!name.trim() && !c.team_name) || name.trim() === c.name}>Lưu</Button></form>}
        <div className="grid border-t border-line p-2">
          <button type="button" className={cx(row, 'text-ink')} onClick={clear}><AppIcon name="trash" size={17} />Xóa lịch sử trò chuyện</button>
          {c.can_leave && <button type="button" className={cx(row, 'text-danger')} onClick={leave}><AppIcon name="logout" size={17} />Rời nhóm</button>}
          {c.can_manage && <button type="button" className={cx(row, 'text-danger')} onClick={disband}><AppIcon name="close" size={17} />Giải tán nhóm</button>}
        </div>
      </>}
      {tab === 'look' && <div className="grid gap-4 px-5 py-4">
        <div aria-hidden="true" className="grid gap-1.5 rounded-xl border border-line bg-surface-2/50 p-3 text-sm" style={lookStyle(look)}>
          <span className="w-fit rounded-2xl border border-line bg-surface px-3 py-1.5 text-ink">Chiều nay họp lúc 14h nhé</span>
          <span className="w-fit justify-self-end rounded-2xl bg-[var(--chat-tone)] px-3 py-1.5 text-white">Ok, mình có mặt</span></div>
        <Choice label="Màu"><div className="flex flex-wrap gap-2">{COLORS.map(([id, label, color]) => <button key={id} type="button" role="radio" aria-checked={look.color === id} aria-label={label} title={label} onClick={() => setLook({ ...look, color: id })} className={cx('size-8 cursor-pointer rounded-full! border-0 ring-offset-2 ring-offset-surface transition-shadow focus-visible:shadow-ring focus-visible:outline-none', look.color === id ? 'ring-2 ring-ink' : 'hover:ring-2 hover:ring-line-2')} style={{ background: color }} />)}</div></Choice>
        <Choice label="Hình nền"><div className="grid grid-cols-4 gap-2">{CHOICES.map(([id, label]) => <button key={id} type="button" role="radio" aria-checked={look.wallpaper === id} aria-label={label} onClick={() => setLook({ ...look, wallpaper: id })} className="grid cursor-pointer gap-1 rounded-lg! border-0 bg-transparent p-0 text-xs text-ink-2 focus-visible:shadow-ring focus-visible:outline-none"><span className={cx('h-14 rounded-lg border bg-surface-2/50', look.wallpaper === id ? 'border-ink ring-1 ring-ink' : 'border-line')} style={lookStyle({ ...look, wallpaper: id })} />{label}</button>)}</div></Choice>
        <Choice label="Kiểu chữ"><div className="grid grid-cols-2 gap-2">{FONTS.map(([id, label, family]) => <button key={id} type="button" role="radio" aria-checked={look.font === id} onClick={() => setLook({ ...look, font: id })} style={{ fontFamily: family }} className={cx('h-10 cursor-pointer rounded-lg! border bg-surface px-3! text-center text-sm text-ink focus-visible:shadow-ring focus-visible:outline-none', look.font === id ? 'border-ink ring-1 ring-ink' : 'border-line hover:bg-surface-2')}>{label}</button>)}</div></Choice>
      </div>}
      {tab === 'members' && <div className="p-2">
        {c.can_invite && <button type="button" className={cx(row, 'text-primary')} onClick={() => setAdding([])}><span className="grid size-[34px] place-items-center rounded-full bg-primary-transparent"><AppIcon name="plus" size={17} /></span>Thêm người</button>}
        <ul className="m-0 min-h-24 list-none p-0">{!members ? <li className="p-3"><Skeleton className="h-9 w-full" /></li> : members.map(p => <li key={p.code} className="flex items-center gap-3 rounded-lg px-3 py-2">
          {onOpenWall ? <button type="button" tabIndex={-1} aria-label={`Ảnh đại diện của ${p.name}`} title="Xem trang cá nhân" className="relative block shrink-0 cursor-pointer rounded-full! border-0 bg-transparent p-0 focus-visible:shadow-ring focus-visible:outline-none after:absolute after:-inset-1" onClick={() => onOpenWall(p.code)}><Avatar name={initials(p.name)} seed={p.code} size={34} /></button> : <Avatar name={initials(p.name)} seed={p.code} size={34} />}<span className="grid min-w-0 flex-1">{onOpenWall ? <button type="button" title="Xem trang cá nhân" className="min-w-0 cursor-pointer truncate rounded-sm! border-0 bg-transparent p-0 text-left text-sm font-medium text-ink hover:underline focus-visible:shadow-ring focus-visible:outline-none" onClick={() => onOpenWall(p.code)}>{p.nick || p.name}{p.code === me && <span className="font-normal text-ink-3"> (bạn)</span>}</button> : <b className="truncate text-sm font-medium text-ink">{p.nick || p.name}{p.code === me && <span className="font-normal text-ink-3"> (bạn)</span>}</b>}<small className="truncate text-xs text-ink-3">{p.nick ? [p.name, p.title].filter(Boolean).join(' · ') : p.title}</small></span>
          {p.role === 'owner' && <span className="rounded-full bg-primary-transparent px-2 py-0.5 text-[11px] font-medium text-primary">Quản lý nhóm</span>}
          {c.can_nick && <button type="button" aria-label={`Đặt biệt danh cho ${p.name}`} title={p.nick ? 'Đổi biệt danh' : 'Đặt biệt danh'} disabled={busy === p.code} onClick={() => { setWho(p.code); setNick(p.nick ?? '') }} className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-full! border-0 bg-transparent text-ink-3 hover:bg-surface-2 hover:text-ink focus-visible:shadow-ring focus-visible:outline-none"><AppIcon name="edit" size={17} /></button>}
          {c.can_manage && p.code !== me && <span className="relative"><button type="button" aria-label={`Tùy chọn với ${p.name}`} aria-haspopup="menu" aria-expanded={who === p.code} disabled={busy === p.code} onClick={() => { setNick(null); setWho(who === p.code ? '' : p.code) }} className="grid size-9 cursor-pointer place-items-center rounded-full! border-0 bg-transparent text-ink-3 hover:bg-surface-2 hover:text-ink focus-visible:shadow-ring focus-visible:outline-none"><AppIcon name="more" size={18} /></button></span>}
          </li>)}</ul>
        {picked && who && <div role="group" aria-label={`Tùy chọn với ${picked.name}`} className="sticky bottom-0 grid border-t border-line bg-surface pt-1">
          <span className="px-3 pt-1.5 text-[12.5px] text-ink-3">{picked.name}</span>
          {nick !== null ? <form className="flex gap-2 px-3 py-2" onSubmit={e => { e.preventDefault(); void rename(picked) }}><input autoFocus aria-label={`Biệt danh của ${picked.name}`} maxLength={40} placeholder={picked.name} className={INP} value={nick} onChange={e => setNick(e.target.value)} /><Button type="submit" variant="primary" busy={busy === picked.code} disabled={nick.trim() === (picked.nick ?? '')}>Lưu</Button><Button variant="ghost" onClick={() => { setNick(null); setWho('') }}>Hủy</Button></form> : <>
          {c.can_manage && picked.code !== me && <><button type="button" className={cx(row, 'text-ink')} onClick={() => appoint(picked, picked.role !== 'owner')}><AppIcon name="people" size={17} />{picked.role === 'owner' ? 'Gỡ quyền quản lý nhóm' : 'Chỉ định làm quản lý nhóm'}</button>
          <button type="button" className={cx(row, 'text-danger')} onClick={() => remove(picked)}><AppIcon name="logout" size={17} />Mời ra khỏi nhóm</button></>}</>}</div>}
      </div>}
    </div>
    {tab === 'look' && <div className="flex items-center justify-between gap-3 border-t border-line px-5 py-3"><span className="text-[13px] text-ink-3">Mọi người trong cuộc trò chuyện đều thấy</span><Button variant="primary" busy={busy === 'look'} disabled={!restyled} onClick={saveLook}>Lưu</Button></div>}
  </Modal>{confirmDialog}</>
}

function Choice({ label, children }: { label: string; children: React.ReactNode }) {
  return <div role="radiogroup" aria-label={label} className="grid gap-2"><span className="text-[13px] font-medium text-ink-2">{label}</span>{children}</div>
}
