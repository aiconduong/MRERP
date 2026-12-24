// Ghi chú (ADR-0146): copy of work.mrecom.vn pages/Notes.jsx — 3 columns (danh mục / danh sách / soạn thảo), folders
// Cá nhân/Công việc, share note or folder with view/edit, pin, colour, archive, auto-save 1.5s. No public link (ADR-0146).
import { useCallback, useEffect, useRef, useState } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import type { Session } from '../types'
import { Button, Select, toast } from '../ui/kit'
import { cx } from '../ui/tw'
import { errorText } from '../taskboard/api'
import { INP, Modal, ModalHeader, useConfirm, vnIncludes } from '../taskboard/shared'
import { notesApi, type FolderForm, type Note, type NoteFolder, type NotePerson, type NoteShare, type Permission } from './api'
import { EDITOR_STYLES, NoteToolbar, buildExtensions } from './editor'

// ─── Helpers ─────────────────────────────────────────────────────────────────────────────────────────────────────
/** Text of note HTML without running it (DOMParser documents do not load images or scripts). */
function stripHtml(html: string | null | undefined) {
  if (!html) return ''
  return new DOMParser().parseFromString(html, 'text/html').body.textContent || ''
}
function timeAgo(value: string | null | undefined) {
  if (!value) return ''
  const d = new Date(value.includes('T') ? value : value.replace(' ', 'T'))
  const diff = Date.now() - d.getTime()
  if (diff < 60000) return 'Vừa xong'
  if (diff < 3600000) return `${Math.floor(diff / 60000)} phút trước`
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} giờ trước`
  if (diff < 7 * 86400000) return `${Math.floor(diff / 86400000)} ngày trước`
  return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })
}
const NOTE_COLORS = [
  { key: '#ffffff', label: 'Trắng' }, { key: '#fef9c3', label: 'Vàng' }, { key: '#dcfce7', label: 'Xanh lá' }, { key: '#dbeafe', label: 'Xanh dương' },
  { key: '#fce7f3', label: 'Hồng' }, { key: '#ede9fe', label: 'Tím' }, { key: '#fee2e2', label: 'Đỏ nhạt' }, { key: '#ffedd5', label: 'Cam nhạt' },
]
const FOLDER_ICONS = ['📁', '📂', '📒', '📓', '📔', '📕', '📗', '📘', '📙', '🗒️', '📄', '📌', '💡', '🔖', '⭐', '🎯', '🏠', '💼', '🎨', '🛠️']
const FOLDER_COLORS = ['#6366f1', '#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6', '#64748b']
const LABEL = 'mb-1 block text-xs font-semibold tracking-wider text-ink-3 uppercase'
const urlOpen = () => new URLSearchParams(window.location.search).get('note')
const dropUrlOpen = () => {
  const url = new URL(window.location.href)
  if (!url.searchParams.has('note')) return
  url.searchParams.delete('note')
  window.history.replaceState(null, '', url)
}
const noteLink = (id: string) => `${window.location.origin}/?workspace=notes&note=${id}`
const P = (d: string, size = 16) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d}/></svg>
const ICON = {
  share: 'M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z',
  edit: 'M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z',
  trash: 'M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16',
  archive: 'M5 8h14M5 8a2 2 0 110-4h14a2 2 0 110 4M5 8v10a2 2 0 002 2h10a2 2 0 002-2V8m-9 4h4',
  save: 'M8 7H5a2 2 0 00-2 2v9a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-3m-1 4l-3 3m0 0l-3-3m3 3V4',
  search: 'M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0',
  plus: 'M12 4v16m8-8H4', close: 'M6 18L18 6M6 6l12 12', menu: 'M4 6h16M4 12h16M4 18h7', back: 'M15 19l-7-7 7-7',
  link: 'M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1',
  copy: 'M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z', check: 'M5 13l4 4L19 7',
}
const Spin = ({ className }: { className?: string }) => <span className={cx('inline-block size-4 animate-spin rounded-full border-2 border-current border-t-transparent', className)}/>
const Initial = ({ name }: { name: string | null | undefined }) => <span className="grid size-8 shrink-0 place-items-center rounded-full bg-purple-transparent text-sm font-bold text-purple">{(name || '?')[0]}</span>

// ─── Folder form ─────────────────────────────────────────────────────────────────────────────────────────────────
function FolderModal({ folder, defaultCategory, onSave, onClose }: { folder: NoteFolder | null; defaultCategory?: 'personal' | 'work'; onSave: (form: FolderForm, id?: string) => Promise<void>; onClose: () => void }) {
  const [form, setForm] = useState<FolderForm>({ name: folder?.name || '', icon: folder?.icon || '📁', color: folder?.color || '#6366f1', category: folder?.category || defaultCategory || 'personal' })
  const [saving, setSaving] = useState(false)
  const submit = async () => {
    if (!form.name.trim()) { toast('Nhập tên thư mục', 'danger'); return }
    setSaving(true)
    try { await onSave(form, folder?.id); onClose() } catch (reason) { toast(errorText(reason, 'Lỗi lưu thư mục'), 'danger') }
    setSaving(false)
  }
  return <Modal onClose={onClose} className="max-w-sm">
    <ModalHeader title={folder ? 'Chỉnh sửa thư mục' : 'Tạo thư mục mới'} onClose={onClose}/>
    <div className="space-y-4 p-5">
      <div><label className={LABEL} htmlFor="note-folder-name">Tên *</label>
        <input id="note-folder-name" autoFocus value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} onKeyDown={(e) => { if (e.key === 'Enter') void submit() }} placeholder="Nhập tên thư mục..." className={INP}/></div>
      <div><span className={LABEL}>Icon</span>
        <div className="flex flex-wrap gap-1.5">{FOLDER_ICONS.map((ic) => <button type="button" key={ic} onClick={() => setForm((f) => ({ ...f, icon: ic }))}
          className={cx('grid size-8 cursor-pointer place-items-center rounded-lg border-2 text-base transition', form.icon === ic ? 'border-primary bg-primary-transparent' : 'border-transparent hover:border-line')}>{ic}</button>)}</div></div>
      <div><span className={LABEL}>Màu sắc</span>
        <div className="flex flex-wrap gap-2">{FOLDER_COLORS.map((c) => <button type="button" key={c} aria-label={c} onClick={() => setForm((f) => ({ ...f, color: c }))} style={{ backgroundColor: c }}
          className={cx('size-7 cursor-pointer rounded-full border-2 transition', form.color === c ? 'scale-110 border-ink' : 'border-transparent hover:scale-105')}/>)}</div></div>
      <div><span className={LABEL}>Loại</span>
        <div className="grid grid-cols-2 gap-2">{([{ val: 'personal', label: 'Cá nhân', icon: '👤' }, { val: 'work', label: 'Công việc', icon: '💼' }] as const).map((o) =>
          <button type="button" key={o.val} onClick={() => setForm((f) => ({ ...f, category: o.val }))}
            className={cx('flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border-2 px-3 py-2 text-sm font-medium transition', form.category === o.val ? 'border-primary bg-primary-transparent text-primary' : 'border-line text-ink-3')}>
            <span>{o.icon}</span>{o.label}</button>)}</div></div>
    </div>
    <div className="flex gap-3 px-5 pb-5">
      <Button className="flex-1" onClick={onClose}>Hủy</Button>
      <Button className="flex-1" variant="primary" disabled={saving || !form.name.trim()} onClick={() => void submit()}>{saving && <Spin/>}{folder ? 'Cập nhật' : 'Tạo thư mục'}</Button>
    </div>
  </Modal>
}

// ─── Share modal (note or folder) ────────────────────────────────────────────────────────────────────────────────
function ShareModal({ title, noteId, shares, people, readOnly = false, onAdd, onRemove, onPermission, onClose }: {
  title: string; noteId?: string; shares: NoteShare[]; people: NotePerson[]; readOnly?: boolean
  onAdd: (p: NotePerson) => void; onRemove: (userId: string) => void; onPermission: (userId: string, p: Permission) => void; onClose: () => void
}) {
  const [search, setSearch] = useState('')
  const [copied, setCopied] = useState(false)
  const suggestions = search && !readOnly ? people.filter((e) => vnIncludes(e.full_name, search) && !shares.some((s) => s.shared_with === e.user_id)).slice(0, 6) : []
  const link = noteId ? noteLink(noteId) : ''
  const copy = () => { void navigator.clipboard?.writeText(link); setCopied(true); window.setTimeout(() => setCopied(false), 2000) }
  return <Modal onClose={onClose} z="z-[90]" className="max-h-[80vh] max-w-md">
    <ModalHeader title={title} onClose={onClose} leading={<span className="text-primary">{P(ICON.share, 20)}</span>}/>
    <div className="flex-1 space-y-4 overflow-y-auto p-5">
      {noteId && <div>
        <span className={LABEL}>Link ghi chú</span>
        <div className="flex items-center gap-2 rounded-lg border border-line bg-surface-2 px-3 py-2">
          <span className="shrink-0 text-ink-3">{P(ICON.link)}</span>
          <span className="min-w-0 flex-1 truncate text-xs text-ink-3">{link}</span>
          <button type="button" onClick={copy} className={cx('flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium transition',
            copied ? 'bg-success-transparent text-success' : 'border border-line bg-surface text-ink-2 hover:border-primary hover:bg-primary-transparent hover:text-primary')}>
            {P(copied ? ICON.check : ICON.copy, 12)}{copied ? 'Đã sao chép' : 'Sao chép'}</button>
        </div>
        <p className="mt-1.5 text-[11px] text-ink-3">Chỉ người được chia sẻ mở được link này.</p>
      </div>}
      {!readOnly && <div>
        <label className={LABEL} htmlFor="note-share-search">Chia sẻ với nhân viên</label>
        <div className="relative">
          <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3">{P(ICON.search)}</span>
          <input id="note-share-search" autoFocus value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tìm theo tên..." className={cx(INP, 'pl-9!')}/>
          {suggestions.length > 0 && <div className="absolute top-full right-0 left-0 z-10 mt-1 overflow-hidden rounded-xl border border-line bg-surface shadow-pop">
            {suggestions.map((emp) => <button type="button" key={emp.user_id} onClick={() => { onAdd(emp); setSearch('') }} className="flex w-full cursor-pointer items-center gap-3 px-4 py-2.5 text-left transition hover:bg-primary-transparent">
              <Initial name={emp.full_name}/>
              <span className="min-w-0"><span className="block truncate text-sm font-medium text-ink">{emp.full_name}</span>{emp.position && <span className="block truncate text-xs text-ink-3">{emp.position}</span>}</span>
              <span className="ml-auto shrink-0 text-primary">{P(ICON.plus)}</span>
            </button>)}
          </div>}
        </div>
      </div>}
      {shares.length > 0 ? <div>
        <span className={LABEL}>{readOnly ? 'Ghi chú dùng chung với' : 'Đã chia sẻ'} · {shares.length} người</span>
        <div className="space-y-2">{shares.map((s) => <div key={s.id} className="flex items-center gap-3 rounded-lg border border-line bg-surface-2 px-3 py-2.5">
          <Initial name={s.full_name || s.username}/>
          <p className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{s.full_name || s.username}</p>
          {readOnly
            ? <span className={cx('flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-xs', s.permission === 'edit' ? 'border-primary/30 bg-primary-transparent text-primary' : 'border-line bg-surface text-ink-3')}>{s.permission === 'edit' ? '✏️ Sửa' : '👁️ Xem'}</span>
            : <button type="button" title="Nhấn để đổi quyền" onClick={() => onPermission(s.shared_with, s.permission === 'edit' ? 'view' : 'edit')}
              className={cx('flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-xs transition hover:opacity-80', s.permission === 'edit' ? 'border-primary/40 bg-primary-transparent text-primary' : 'border-line bg-surface text-ink-3')}>{s.permission === 'edit' ? '✏️ Sửa' : '👁️ Xem'}</button>}
          {!readOnly && <button type="button" aria-label="Gỡ chia sẻ" title="Gỡ chia sẻ" onClick={() => onRemove(s.shared_with)} className="shrink-0 cursor-pointer rounded-lg p-1.5 text-ink-3 transition hover:bg-danger-transparent hover:text-danger">{P(ICON.close)}</button>}
        </div>)}</div>
      </div> : !readOnly && <div className="py-6 text-center">
        <div className="mb-2 text-4xl">🔒</div>
        <p className="text-sm text-ink-3">Chưa chia sẻ với ai</p>
        <p className="mt-1 text-xs text-ink-3">Tìm tên nhân viên để chia sẻ</p>
      </div>}
    </div>
  </Modal>
}

// ─── Link prompt (work.mrecom uses window.prompt) ─────────────────────────────────────────────────────────────────
type LinkAsk = { value: string; resolve: (url: string | null) => void }
function useLinkPrompt(): [(current: string) => Promise<string | null>, React.ReactNode] {
  const [pending, setPending] = useState<LinkAsk | null>(null)
  const ask = useCallback((current: string) => new Promise<string | null>((resolve) => setPending({ value: current, resolve })), [])
  const close = (url: string | null) => { pending?.resolve(url); setPending(null) }
  const dialog = pending ? <Modal z="z-[110]" onClose={() => close(null)} className="max-w-sm">
    <form className="px-5 pt-5 pb-4" onSubmit={(e) => { e.preventDefault(); close(pending.value.trim()) }}>
      <label className={LABEL} htmlFor="note-link-url">Nhập URL:</label>
      <input id="note-link-url" autoFocus value={pending.value} onChange={(e) => setPending({ ...pending, value: e.target.value })} className={INP} placeholder="https://..."/>
      <div className="mt-4 flex gap-2"><Button className="flex-1" onClick={() => close(null)}>Hủy</Button><Button className="flex-1" variant="primary" type="submit">Đồng ý</Button></div>
    </form>
  </Modal> : null
  return [ask, dialog]
}

// ─── Col 2: list item ────────────────────────────────────────────────────────────────────────────────────────────
function NoteListItem({ note, selected, onClick }: { note: Note; selected: boolean; onClick: () => void }) {
  return <button type="button" onClick={onClick} className={cx('block w-full cursor-pointer border-b border-l-2 border-b-line px-3 py-2.5 text-left transition-colors select-none',
    selected ? 'border-l-primary bg-primary-transparent' : 'border-l-transparent hover:bg-surface-2')}>
    <span className="flex min-w-0 items-center gap-1.5">
      {!!note.is_pinned && <span className="shrink-0 text-xs" title="Đã ghim">📌</span>}
      <span className={cx('flex-1 truncate text-sm', selected ? 'font-semibold text-primary' : 'font-medium text-ink-2')}>{note.title || <span className="font-normal text-ink-3 italic">Không có tiêu đề</span>}</span>
    </span>
    <span className="mt-0.5 block pl-0.5 text-[11px] text-ink-3">{timeAgo(note.updated_at)}</span>
  </button>
}

// ─── Col 3: detail panel ─────────────────────────────────────────────────────────────────────────────────────────
function NoteDetailPanel({ note, folders, people, onUpdate, onDelete }: { note: Note; folders: NoteFolder[]; people: NotePerson[]; onUpdate: (n: Note) => void; onDelete: (id: string) => void }) {
  const [title, setTitle] = useState(note.title || '')
  const [color, setColor] = useState(note.color || '#ffffff')
  const [pinned, setPinned] = useState(!!note.is_pinned)
  const [folder, setFolder] = useState(note.folder_id ?? '')
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [showShare, setShowShare] = useState(false)
  const [colorOpen, setColorOpen] = useState(false)
  const [shares, setShares] = useState<NoteShare[]>(note.shares || [])
  const saveTimer = useRef<number | undefined>(undefined)
  const [confirm, confirmDialog] = useConfirm()
  const [askLink, linkDialog] = useLinkPrompt()
  const canEdit = !!note.is_owner || note.my_permission === 'edit'

  const editor = useEditor({ extensions: buildExtensions(), content: note.content || '', editable: canEdit, onUpdate: () => setDirty(true) })

  useEffect(() => {
    notesApi.note(note.id).then((r) => setShares(r.shares || [])).catch(() => {})
  }, [note.id])

  const doSave = async () => {
    if (!editor || editor.isDestroyed) return
    try {
      const r = await notesApi.updateNote(note.id, { title, content: editor.getHTML(), color, is_pinned: pinned ? 1 : 0, folder_id: folder || null })
      onUpdate({ ...r, my_permission: note.my_permission })
      setDirty(false)
    } catch (reason) { toast(errorText(reason, 'Lỗi lưu ghi chú'), 'danger') }
    setSaving(false)
  }
  // Auto-save debounce 1.5s (work.mrecom)
  useEffect(() => {
    if (!dirty || !canEdit) return
    window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => void doSave(), 1500)
    return () => window.clearTimeout(saveTimer.current)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dirty, title, color, pinned, folder])

  const manualSave = () => { window.clearTimeout(saveTimer.current); setSaving(true); void doSave() }
  const remove = async () => {
    if (!await confirm('Xóa ghi chú này?', { confirmLabel: 'Xóa', danger: true })) return
    try { await notesApi.deleteNote(note.id); onDelete(note.id) } catch (reason) { toast(errorText(reason, 'Lỗi xóa ghi chú'), 'danger') }
  }
  const archive = async () => {
    try { await notesApi.updateNote(note.id, { is_archived: note.is_archived ? 0 : 1 }); onDelete(note.id) } catch (reason) { toast(errorText(reason), 'danger') }
  }
  const addShare = async (emp: NotePerson) => { try { setShares((await notesApi.shareNote(note.id, emp.user_id, 'view')).shares) } catch (reason) { toast(errorText(reason, 'Lỗi chia sẻ'), 'danger') } }
  const removeShare = async (userId: string) => { try { setShares((await notesApi.unshareNote(note.id, userId)).shares) } catch (reason) { toast(errorText(reason, 'Lỗi gỡ chia sẻ'), 'danger') } }
  const changePermission = async (userId: string, p: Permission) => { try { setShares((await notesApi.shareNote(note.id, userId, p)).shares) } catch (reason) { toast(errorText(reason, 'Lỗi cập nhật quyền'), 'danger') } }

  const folderObj = folders.find((f) => f.id === folder)
  return <div className="flex min-h-0 flex-1 flex-col" style={{ backgroundColor: color }}>
    {/* Meta bar */}
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-black/10 bg-white/40 px-4 py-2">
      <Select aria-label="Thư mục" value={folder} disabled={!canEdit} onChange={(e) => { setFolder(e.target.value); setDirty(true) }}
        wrapperClassName="max-w-[160px]" className="h-7 rounded-lg! border-black/10! bg-white/70 px-2 py-1 text-xs! text-ink-2">
        <option value="">📁 Thư mục</option>
        {folders.map((f) => <option key={f.id} value={f.id}>{f.icon} {f.name}</option>)}
      </Select>
      {canEdit && <div className="relative" onMouseLeave={() => setColorOpen(false)}>
        <button type="button" title="Màu nền" aria-label="Màu nền" onClick={() => setColorOpen((o) => !o)} onMouseEnter={() => setColorOpen(true)} className="flex cursor-pointer items-center gap-1 rounded-lg p-1.5 transition hover:bg-black/10">
          <span className="size-4 rounded-full border border-line" style={{ backgroundColor: color }}/>
        </button>
        {colorOpen && <div className="absolute top-full left-0 z-50 flex w-[148px] flex-wrap gap-1.5 rounded-xl border border-line bg-surface p-2 shadow-pop">
          {NOTE_COLORS.map((c) => <button type="button" key={c.key} title={c.label} aria-label={c.label} onClick={() => { setColor(c.key); setDirty(true) }} style={{ backgroundColor: c.key }}
            className={cx('size-7 cursor-pointer rounded-full border-2 transition hover:scale-110', color === c.key ? 'border-primary' : 'border-line')}/>)}
        </div>}
      </div>}
      <div className="flex-1"/>
      {canEdit && <button type="button" onClick={() => { setPinned((p) => !p); setDirty(true) }} title={pinned ? 'Bỏ ghim' : 'Ghim'} aria-label={pinned ? 'Bỏ ghim' : 'Ghim'}
        className={cx('cursor-pointer rounded-lg p-1.5 transition hover:bg-black/10', pinned ? 'text-warning' : 'text-ink-3')}><span className="text-sm">{pinned ? '📌' : '📍'}</span></button>}
      {canEdit && <button type="button" onClick={() => void archive()} title={note.is_archived ? 'Bỏ lưu trữ' : 'Lưu trữ'} aria-label="Lưu trữ" className="cursor-pointer rounded-lg p-1.5 text-ink-3 transition hover:bg-black/10 hover:text-primary">{P(ICON.archive)}</button>}
      {(shares.length > 0 || !!note.is_owner) && <button type="button" onClick={() => setShowShare(true)} title={note.is_owner ? 'Chia sẻ' : 'Xem người dùng chung'} aria-label="Chia sẻ"
        className="relative cursor-pointer rounded-lg p-1.5 text-ink-3 transition hover:bg-black/10 hover:text-primary">
        {P(ICON.share)}
        {shares.length > 0 && <span className="absolute -top-0.5 -right-0.5 grid size-3.5 place-items-center rounded-full bg-primary text-[9px] leading-none font-bold text-white">{shares.length}</span>}
      </button>}
      {!!note.is_owner && <button type="button" onClick={() => void remove()} title="Xóa" aria-label="Xóa" className="cursor-pointer rounded-lg p-1.5 text-ink-3 transition hover:bg-black/10 hover:text-danger">{P(ICON.trash)}</button>}
      {canEdit && <button type="button" onClick={manualSave} disabled={!dirty && !saving} title="Lưu ngay" aria-label="Lưu ngay"
        className={cx('cursor-pointer rounded-lg p-1.5 transition disabled:cursor-default', dirty ? 'text-primary hover:bg-primary-transparent' : 'text-ink-3')}>
        {saving ? <Spin className="text-primary"/> : P(ICON.save)}</button>}
    </div>

    {/* Title */}
    <div className="shrink-0 px-6 pt-5 pb-1">
      <input aria-label="Tiêu đề ghi chú" value={title} readOnly={!canEdit} onChange={(e) => { setTitle(e.target.value); setDirty(true) }} placeholder="Tiêu đề ghi chú..."
        className="w-full border-0! bg-transparent! p-0! text-2xl! font-bold! text-ink shadow-none! outline-none! placeholder:text-ink-3"/>
      <div className="mt-1 flex items-center gap-3">
        {folderObj && <span className="text-xs text-ink-3">{folderObj.icon} {folderObj.name}</span>}
        <span className="text-xs text-ink-3">{dirty ? '✏️ Chưa lưu...' : `Cập nhật ${timeAgo(note.updated_at)}`}</span>
        {!canEdit && <span className="text-xs text-ink-3">· 👁️ Chỉ xem</span>}
      </div>
    </div>

    {canEdit && <NoteToolbar editor={editor} onAskLink={askLink}/>}
    <div className="flex-1 overflow-y-auto overscroll-contain">
      <EditorContent editor={editor} className="note-prosemirror px-6 py-4"/>
    </div>

    {showShare && <ShareModal title={note.is_owner ? `Chia sẻ: ${note.title || 'Ghi chú'}` : `Dùng chung: ${note.title || 'Ghi chú'}`} noteId={note.id} shares={shares} people={people}
      readOnly={!note.is_owner} onAdd={(p) => void addShare(p)} onRemove={(u) => void removeShare(u)} onPermission={(u, p) => void changePermission(u, p)} onClose={() => setShowShare(false)}/>}
    {confirmDialog}{linkDialog}
  </div>
}

// ─── Main page — 3-column layout ─────────────────────────────────────────────────────────────────────────────────
export function NotesWorkspace({ session }: { session: Session }) {
  void session
  const [notes, setNotes] = useState<Note[]>([])
  const [folders, setFolders] = useState<NoteFolder[]>([])
  const [people, setPeople] = useState<NotePerson[]>([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<Note | null>(null)
  const [col1Open, setCol1Open] = useState(false)
  const [creating, setCreating] = useState(false)
  const [folderModal, setFolderModal] = useState<NoteFolder | { _new: true; category: 'personal' | 'work' } | null>(null)
  const [folderShare, setFolderShare] = useState<NoteFolder | null>(null)
  const [confirm, confirmDialog] = useConfirm()
  const linked = useRef<string | null>(null)
  const fixed = ['all', 'pinned', 'archived', 'shared']

  const loadNotes = useCallback(async () => {
    setLoading(true)
    try {
      if (filter === 'shared') setNotes(await notesApi.notes({ filter: 'shared', archived: '0' }))
      else {
        const params: Record<string, string> = { archived: filter === 'archived' ? '1' : '0' }
        if (!fixed.includes(filter)) params.folder_id = filter
        setNotes(await notesApi.notes(params))
      }
    } catch (reason) { toast(errorText(reason, 'Lỗi tải ghi chú'), 'danger') }
    setLoading(false)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter])
  const loadFolders = useCallback(() => { notesApi.folders().then(setFolders).catch(() => {}) }, [])

  useEffect(() => { void loadNotes() }, [loadNotes])
  useEffect(() => { loadFolders() }, [loadFolders])
  useEffect(() => { notesApi.people().then(setPeople).catch(() => {}) }, [])

  // Deep link ?note=<id> (from the share link or a notification): open it, the server checks access.
  useEffect(() => {
    const open = () => {
      const id = urlOpen()
      if (!id) return
      dropUrlOpen()
      notesApi.note(id).then((full) => { if (full?.id) { linked.current = full.id; setSelected(full) } }).catch(() => toast('Ghi chú không tồn tại hoặc bạn không có quyền xem', 'danger'))
    }
    open()
    window.addEventListener('popstate', open)
    return () => window.removeEventListener('popstate', open)
  }, [])

  // Auto-select first note when list loads
  useEffect(() => {
    if (!loading && notes.length > 0 && !selected) setSelected(notes[0])
    if (!loading && notes.length === 0) setSelected((s) => s && s.id === linked.current ? s : null)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, notes.length])

  const createNew = async () => {
    if (creating) return
    setCreating(true)
    try {
      const folderId = !fixed.includes(filter) ? filter : null
      const r = await notesApi.createNote({ title: '', content: '', color: '#ffffff', is_pinned: 0, folder_id: folderId })
      setNotes((prev) => [r, ...prev])
      setSelected(r)
    } catch (reason) { toast(errorText(reason, 'Lỗi tạo ghi chú'), 'danger') }
    setCreating(false)
  }
  const updateNote = useCallback((u: Note) => {
    setNotes((prev) => prev.map((n) => n.id === u.id ? { ...n, ...u } : n))
    setSelected((s) => s?.id === u.id ? { ...s, ...u } : s)
  }, [])
  const deleteNote = useCallback((id: string) => {
    setNotes((prev) => {
      const next = prev.filter((n) => n.id !== id)
      setSelected((s) => s?.id !== id ? s : next[0] ?? null)
      return next
    })
  }, [])

  const saveFolder = async (form: FolderForm, id?: string) => {
    if (id) { const r = await notesApi.updateFolder(id, form); setFolders((prev) => prev.map((f) => f.id === r.id ? r : f)) }
    else { const r = await notesApi.createFolder(form); setFolders((prev) => [...prev, r]) }
  }
  const deleteFolder = async (fd: NoteFolder) => {
    if (!await confirm(`Xóa thư mục "${fd.name}"?`, { confirmLabel: 'Xóa', danger: true })) return
    try {
      await notesApi.deleteFolder(fd.id)
      setFolders((prev) => prev.filter((f) => f.id !== fd.id))
      if (filter === fd.id) setFilter('all')
    } catch (reason) { toast(errorText(reason), 'danger') }
  }
  const setFolderShares = (id: string, shares: NoteShare[]) => {
    setFolderShare((prev) => prev ? { ...prev, shares } : null)
    setFolders((prev) => prev.map((f) => f.id === id ? { ...f, shares } : f))
  }
  const folderAdd = async (emp: NotePerson) => { if (!folderShare) return; try { setFolderShares(folderShare.id, (await notesApi.shareFolder(folderShare.id, emp.user_id, 'view')).shares) } catch (reason) { toast(errorText(reason, 'Lỗi chia sẻ'), 'danger') } }
  const folderRemove = async (userId: string) => { if (!folderShare) return; try { setFolderShares(folderShare.id, (await notesApi.unshareFolder(folderShare.id, userId)).shares) } catch (reason) { toast(errorText(reason, 'Lỗi gỡ chia sẻ'), 'danger') } }
  const folderPermission = async (userId: string, p: Permission) => { if (!folderShare) return; try { setFolderShares(folderShare.id, (await notesApi.shareFolder(folderShare.id, userId, p)).shares) } catch (reason) { toast(errorText(reason, 'Lỗi cập nhật quyền'), 'danger') } }

  const filtered = notes.filter((n) => {
    if (filter === 'pinned' && !n.is_pinned) return false
    if (search && !vnIncludes(n.title, search) && !vnIncludes(stripHtml(n.content), search)) return false
    return true
  })
  const personalFolders = folders.filter((f) => !f.category || f.category === 'personal')
  const workFolders = folders.filter((f) => f.category === 'work')
  const NAV = [
    { key: 'all', icon: '📝', label: 'Tất cả', count: filter === 'all' ? notes.filter((n) => !n.is_archived).length : 0 },
    { key: 'pinned', icon: '📌', label: 'Đã ghim', count: filter === 'all' || filter === 'pinned' ? notes.filter((n) => n.is_pinned && !n.is_archived).length : 0 },
    { key: 'shared', icon: '👥', label: 'Được chia sẻ', count: 0 },
    { key: 'archived', icon: '🗂️', label: 'Lưu trữ', count: 0 },
  ]
  const heading = filter === 'all' ? 'Tất cả' : filter === 'pinned' ? 'Đã ghim' : filter === 'archived' ? 'Lưu trữ' : filter === 'shared' ? 'Được chia sẻ' : folders.find((f) => f.id === filter)?.name || 'Ghi chú'
  const pick = (key: string) => { linked.current = null; setFilter(key); setSelected(null); setCol1Open(false) }

  const folderItem = (fd: NoteFolder) => {
    const active = filter === fd.id
    return <div key={fd.id} className="group relative">
      <button type="button" onClick={() => pick(fd.id)} style={active ? { color: fd.color } : undefined}
        className={cx('flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-all', active ? 'bg-surface font-semibold shadow-xs' : 'text-ink-2 hover:bg-surface hover:shadow-xs')}>
        <span className="grid size-6 shrink-0 place-items-center rounded-lg text-sm" style={{ backgroundColor: `${fd.color}20` }}>{fd.icon}</span>
        <span className="flex-1 truncate">{fd.name}</span>
        {!fd.is_owner && <span className="text-[10px] text-ink-3" title="Được chia sẻ">👥</span>}
      </button>
      {!!fd.is_owner && <span className="absolute top-1/2 right-1 flex -translate-y-1/2 gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
        <button type="button" onClick={() => setFolderShare({ ...fd })} title="Chia sẻ thư mục" aria-label="Chia sẻ thư mục" className="cursor-pointer rounded p-0.5 text-ink-3 hover:bg-surface-2 hover:text-primary">{P(ICON.share, 12)}</button>
        <button type="button" onClick={() => setFolderModal(fd)} title="Đổi tên" aria-label="Đổi tên" className="cursor-pointer rounded p-0.5 text-ink-3 hover:bg-surface-2 hover:text-ink">{P(ICON.edit, 12)}</button>
        <button type="button" onClick={() => void deleteFolder(fd)} title="Xóa" aria-label="Xóa thư mục" className="cursor-pointer rounded p-0.5 text-ink-3 hover:bg-surface-2 hover:text-danger">{P(ICON.trash, 12)}</button>
      </span>}
    </div>
  }
  const section = (label: string, category: 'personal' | 'work', list: NoteFolder[]) => <>
    <div className="flex items-center justify-between px-1 pt-3 pb-1">
      <span className="text-[10px] font-bold tracking-widest text-ink-3 uppercase">{label}</span>
      <button type="button" aria-label={`Thêm thư mục ${label}`} onClick={() => setFolderModal({ _new: true, category })} className="grid size-4 cursor-pointer place-items-center rounded bg-primary text-xs font-bold text-white hover:bg-primary/85">+</button>
    </div>
    {list.length === 0 ? <p className="px-2 py-1 text-[11px] text-ink-3">Chưa có thư mục</p> : list.map(folderItem)}
  </>

  return <div className="tw relative flex h-[calc(100dvh-96px)] min-h-[520px] max-md:h-[calc(100dvh-var(--dx-top)-var(--dx-bottom)-40px)] max-md:min-h-[420px] overflow-hidden rounded-card border border-line bg-surface shadow-card md:h-[calc(100dvh-112px)]">
    <style>{EDITOR_STYLES}</style>
    {col1Open && <div className="absolute inset-0 z-30 bg-black/40 lg:hidden" onClick={() => setCol1Open(false)}/>}

    {/* Col 1 — Danh mục */}
    <aside className={cx('absolute inset-y-0 left-0 z-40 flex w-56 flex-col overflow-hidden border-r border-line bg-surface-2 transition-transform duration-200 lg:static lg:w-[15%] lg:max-w-[200px] lg:min-w-[160px] lg:shrink-0 lg:translate-x-0',
      col1Open ? 'translate-x-0' : '-translate-x-full')}>
      <div className="flex items-center justify-between border-b border-line px-3 py-3">
        <span className="text-xs font-bold tracking-widest text-ink-3 uppercase">Ghi chú</span>
        <button type="button" aria-label="Đóng" className="cursor-pointer rounded p-1 text-ink-3 hover:text-ink lg:hidden" onClick={() => setCol1Open(false)}>{P(ICON.close)}</button>
      </div>
      <div className="flex-1 space-y-0.5 overflow-y-auto overscroll-contain px-2 py-2">
        {NAV.map((item) => <button type="button" key={item.key} onClick={() => pick(item.key)}
          className={cx('flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs font-medium transition-all', filter === item.key ? 'bg-primary-transparent font-semibold text-primary' : 'text-ink-2 hover:bg-surface hover:text-ink hover:shadow-xs')}>
          <span className="text-sm leading-none">{item.icon}</span>
          <span className="flex-1">{item.label}</span>
          {item.count > 0 && <span className="text-[10px] font-bold text-ink-3 tabular-nums">{item.count}</span>}
        </button>)}
        {section('Cá nhân', 'personal', personalFolders)}
        {section('Công việc', 'work', workFolders)}
      </div>
    </aside>

    {/* Col 2 — Danh sách ghi chú */}
    <div className={cx('min-h-0 w-full shrink-0 flex-col overflow-hidden border-r border-line bg-surface lg:flex lg:w-[15%] lg:max-w-[220px] lg:min-w-[180px]', selected ? 'hidden' : 'flex')}>
      <div className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-2.5">
        <button type="button" aria-label="Danh mục" className="-ml-0.5 cursor-pointer rounded-lg p-1.5 text-ink-3 hover:bg-surface-2 hover:text-ink lg:hidden" onClick={() => setCol1Open(true)}>{P(ICON.menu)}</button>
        <span className="flex-1 truncate text-xs font-semibold text-ink-2">{heading}</span>
        <span className="text-[10px] text-ink-3">{filtered.length}</span>
        {filter !== 'shared' && <button type="button" onClick={() => void createNew()} disabled={creating} title="Tạo ghi chú mới" aria-label="Tạo ghi chú mới"
          className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-lg bg-primary text-white transition hover:bg-primary/85 disabled:opacity-50">
          {creating ? <Spin className="size-3"/> : P(ICON.plus, 14)}</button>}
      </div>
      <div className="shrink-0 border-b border-line px-2 py-1.5">
        <div className="relative">
          <span className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-ink-3">{P(ICON.search, 14)}</span>
          <input type="text" aria-label="Tìm ghi chú" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tìm kiếm..."
            className="w-full rounded-lg! border border-line! bg-surface-2 py-1.5 pr-3 pl-7 text-xs text-ink outline-none! focus:border-primary!"/>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto overscroll-contain">
        {loading ? <div className="flex items-center justify-center py-8 text-primary"><Spin/></div>
          : filtered.length === 0 ? <div className="px-3 py-8 text-center">
            <p className="text-[11px] text-ink-3">{search ? 'Không tìm thấy' : 'Chưa có ghi chú'}</p>
            {!search && filter !== 'shared' && <button type="button" onClick={() => void createNew()} className="mt-2 cursor-pointer text-xs font-medium text-primary">+ Tạo mới</button>}
          </div>
          : filtered.map((n) => <NoteListItem key={n.id} note={n} selected={selected?.id === n.id} onClick={() => setSelected(n)}/>)}
      </div>
    </div>

    {/* Col 3 — Detail */}
    <div className={cx('min-h-0 flex-1 flex-col overflow-hidden lg:flex', selected ? 'flex' : 'hidden')}>
      {selected ? <>
        <div className="flex shrink-0 items-center gap-2 border-b border-line bg-surface px-3 py-2 lg:hidden">
          <button type="button" onClick={() => setSelected(null)} className="flex cursor-pointer items-center gap-1.5 text-xs font-medium text-primary">{P(ICON.back)}Danh sách</button>
        </div>
        <NoteDetailPanel key={selected.id} note={selected} folders={folders} people={people} onUpdate={updateNote} onDelete={deleteNote}/>
      </> : <div className="flex h-full flex-col items-center justify-center text-center select-none">
        <div className="mb-3 text-5xl opacity-30">📝</div>
        <p className="text-sm font-medium text-ink-3">Chọn ghi chú để xem</p>
        <Button className="mt-3" variant="primary" disabled={creating} onClick={() => void createNew()}>+ Tạo ghi chú mới</Button>
      </div>}
    </div>

    {folderModal && <FolderModal folder={'_new' in folderModal ? null : folderModal} defaultCategory={'_new' in folderModal ? folderModal.category : undefined} onSave={saveFolder} onClose={() => setFolderModal(null)}/>}
    {folderShare && <ShareModal title={`Chia sẻ thư mục: ${folderShare.name}`} shares={folderShare.shares || []} people={people}
      onAdd={(p) => void folderAdd(p)} onRemove={(u) => void folderRemove(u)} onPermission={(u, p) => void folderPermission(u, p)} onClose={() => setFolderShare(null)}/>}
    {confirmDialog}
  </div>
}
