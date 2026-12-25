// Tài liệu (ADR-0152): copy of work.mrecom.vn pages/Documents.jsx — sidebar (Tất cả / Của tôi / Được chia sẻ / Lưu trữ,
// Thư mục, Danh mục), list or grid with bulk actions, full-screen editor (Văn bản with Tiptap, YouTube and a table of
// contents, or an embedded Google Sheet), sharing with people (Xem/Sửa) or Teams (work's departments), company-public.
// Drawn with the ERP kit and the Ghi chú editor (ADR-0146). No public link for outsiders (ADR-0152).
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { EditorContent, Node, mergeAttributes, useEditor, type Editor } from '@tiptap/react'
import type { Session } from '../types'
import { Combobox } from '../ui/combobox'
import { Button, Select, toast } from '../ui/kit'
import { cx } from '../ui/tw'
import { errorText } from '../taskboard/api'
import { INP, LABEL, Modal, ModalHeader, Pagination, useConfirm } from '../taskboard/shared'
import { EDITOR_STYLES, NoteToolbar, buildExtensions } from '../notes/editor'
import { ICON, Initial, P, PersonList, PersonSearch, TeamShares, VisibilityPick } from './sharing'
import { docsApi, type Doc, type DocCategory, type DocFolder, type DocPerson, type DocTeam, type DocType, type Permission, type Visibility } from './api'

// ─── Helpers ─────────────────────────────────────────────────────────────────────────────────────────────────────
const Spin = ({ className }: { className?: string }) => <span className={cx('inline-block size-4 animate-spin rounded-full border-2 border-current border-t-transparent', className)}/>
const CATEGORY_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#06b6d4', '#84cc16']
const CATEGORY_ICONS = ['📁', '📂', '📝', '📊', '📋', '📌', '🗂️', '💡', '🔧', '⭐', '🎯', '📚']
const PER_PAGE = 20
const FILTERS = [
  { key: 'all', icon: '🗂️', label: 'Tất cả' }, { key: 'mine', icon: '👤', label: 'Của tôi' },
  { key: 'shared', icon: '🔗', label: 'Được chia sẻ' }, { key: 'archived', icon: '🗄️', label: 'Lưu trữ' },
] as const

function formatDate(value: string | null | undefined) {
  if (!value) return ''
  const d = new Date(value), diff = Date.now() - d.getTime()
  if (diff < 60000) return 'Vừa xong'
  if (diff < 3600000) return `${Math.floor(diff / 60000)} phút`
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} giờ`
  return d.toLocaleDateString('vi-VN')
}
type Gsheet = { sheetId: string | null; url: string | null; history: { url: string; sheetId: string; changedAt: string | null }[] }
function parseGsheet(raw: string | null | undefined): Gsheet {
  try {
    const p = JSON.parse(raw || '{}')
    if (p && typeof p === 'object') return { sheetId: p.sheetId || null, url: p.url || null, history: Array.isArray(p.history) ? p.history : [] }
  } catch { /* not JSON */ }
  return { sheetId: null, url: null, history: [] }
}
const extractSheetId = (url: string) => url.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/)?.[1] ?? null
const embedUrl = (sheetId: string) => `https://docs.google.com/spreadsheets/d/${sheetId}/edit?rm=minimal&embedded=true`
const docLink = (id: string) => `${window.location.origin}/?workspace=documents&doc=${id}`
const urlDoc = () => new URLSearchParams(window.location.search).get('doc')
const dropUrlDoc = () => {
  const url = new URL(window.location.href)
  if (!url.searchParams.has('doc')) return
  url.searchParams.delete('doc')
  window.history.replaceState(null, '', url)
}
type TocItem = { level: number; text: string; idx: number }
function parseTOC(html: string): TocItem[] {
  if (!html) return []
  const items: TocItem[] = []
  new DOMParser().parseFromString(html, 'text/html').body.querySelectorAll('h1,h2,h3,h4').forEach((el, idx) => {
    const text = el.textContent?.trim()
    if (text) items.push({ level: Number(el.tagName[1]), text, idx })
  })
  return items
}

// ─── YouTube embed (work.mrecom custom node: <div data-yt-id>, iframe drawn only in the editor view) ─────────────
const parseYoutubeId = (url: string) => url.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/)?.[1] ?? null
const YoutubeEmbed = Node.create({
  name: 'youtubeEmbed', group: 'block', atom: true, draggable: true,
  addAttributes() { return { videoId: { default: null } } },
  parseHTML() { return [{ tag: 'div[data-yt-id]', getAttrs: (el) => ({ videoId: (el as HTMLElement).getAttribute('data-yt-id') }) }] },
  renderHTML({ node, HTMLAttributes }) { return ['div', mergeAttributes({ 'data-yt-id': node.attrs.videoId }, HTMLAttributes)] },
  addNodeView() {
    return ({ node }) => {
      const wrapper = document.createElement('div')
      wrapper.className = 'yt-embed'
      const id = String(node.attrs.videoId || '')
      if (/^[a-zA-Z0-9_-]{11}$/.test(id)) {
        const aspect = document.createElement('div')
        aspect.className = 'yt-aspect'
        const iframe = document.createElement('iframe')
        iframe.src = `https://www.youtube.com/embed/${id}?rel=0`
        iframe.setAttribute('allowfullscreen', '')
        iframe.setAttribute('allow', 'accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share')
        iframe.setAttribute('loading', 'lazy')
        iframe.title = 'YouTube'
        aspect.appendChild(iframe)
        wrapper.appendChild(aspect)
      }
      return { dom: wrapper, selectNode() { wrapper.classList.add('yt-embed--selected') }, deselectNode() { wrapper.classList.remove('yt-embed--selected') } }
    }
  },
})
const DOC_STYLES = `${EDITOR_STYLES}
  .doc-prosemirror .ProseMirror { min-height: 500px; }
  .doc-prosemirror .yt-embed { margin: 1em 0; border-radius: 12px; overflow: hidden; border: 2px solid transparent; }
  .doc-prosemirror .yt-embed--selected { border-color: #3b82f6; }
  .doc-prosemirror .yt-aspect { position: relative; padding-bottom: 56.25%; height: 0; background: #000; border-radius: 10px; overflow: hidden; }
  .doc-prosemirror .yt-aspect iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; }
`

function YoutubeButton({ editor }: { editor: Editor }) {
  const [open, setOpen] = useState(false)
  const [url, setUrl] = useState('')
  const insert = () => {
    const id = parseYoutubeId(url.trim())
    if (!id) { toast('URL YouTube không hợp lệ', 'danger'); return }
    editor.chain().focus().insertContent({ type: 'youtubeEmbed', attrs: { videoId: id } }).run()
    setUrl(''); setOpen(false)
  }
  return <div className="relative shrink-0">
    <button type="button" title="Nhúng video YouTube" aria-label="Nhúng video YouTube" onMouseDown={(e) => { e.preventDefault(); setOpen((v) => !v) }}
      className="cursor-pointer rounded-md p-1.5 text-ink-2 hover:bg-surface-2"><svg className="size-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M23.498 6.186a3.016 3.016 0 00-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 00.502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 002.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 002.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/></svg></button>
    {open && <div className="absolute top-full left-0 z-50 mt-1 w-80 rounded-xl border border-line bg-surface p-3 shadow-pop">
      <p className="mb-2 text-xs font-semibold text-ink">Nhúng video YouTube</p>
      <input autoFocus value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') insert(); if (e.key === 'Escape') setOpen(false) }} placeholder="Dán link YouTube vào đây..." className={cx(INP, 'mb-2 text-xs')}/>
      <div className="flex gap-2"><Button size="sm" className="flex-1" variant="primary" onClick={insert}>Chèn video</Button><Button size="sm" onClick={() => setOpen(false)}>Huỷ</Button></div>
    </div>}
  </div>
}

type LinkAsk = { value: string; resolve: (url: string | null) => void }
function useLinkPrompt(): [(current: string) => Promise<string | null>, ReactNode] {
  const [pending, setPending] = useState<LinkAsk | null>(null)
  const ask = useCallback((current: string) => new Promise<string | null>((resolve) => setPending({ value: current, resolve })), [])
  const close = (url: string | null) => { pending?.resolve(url); setPending(null) }
  const dialog = pending ? <Modal z="z-[120]" onClose={() => close(null)} className="max-w-sm">
    <form className="px-5 pt-5 pb-4" onSubmit={(e) => { e.preventDefault(); close(pending.value.trim()) }}>
      <label className={LABEL} htmlFor="doc-link-url">Nhập URL:</label>
      <input id="doc-link-url" autoFocus value={pending.value} onChange={(e) => setPending({ ...pending, value: e.target.value })} className={INP} placeholder="https://..."/>
      <div className="mt-4 flex gap-2"><Button className="flex-1" onClick={() => close(null)}>Hủy</Button><Button className="flex-1" variant="primary" type="submit">Đồng ý</Button></div>
    </form>
  </Modal> : null
  return [ask, dialog]
}

// ─── Rich-text editor ────────────────────────────────────────────────────────────────────────────────────────────
function RichEditor({ docId, content, readOnly, onChange }: { docId: string; content: string; readOnly: boolean; onChange: (html: string) => void }) {
  const [askLink, linkDialog] = useLinkPrompt()
  const editor = useEditor({
    extensions: buildExtensions('Bắt đầu soạn thảo tài liệu của bạn...', [YoutubeEmbed]),
    content: content || '', editable: !readOnly,
    onUpdate: ({ editor: e }) => onChange(e.getHTML()),
  }, [docId])
  useEffect(() => { if (editor && !editor.isDestroyed) editor.setEditable(!readOnly) }, [editor, readOnly])
  return <>
    <style>{DOC_STYLES}</style>
    {!readOnly && <NoteToolbar editor={editor} onAskLink={askLink} extra={editor ? <YoutubeButton editor={editor}/> : null}/>}
    <div className="doc-prosemirror note-prosemirror mx-auto w-full max-w-4xl flex-1 px-6 py-6 sm:px-12 sm:py-8"><EditorContent editor={editor}/></div>
    {linkDialog}
  </>
}

// User 19/12/2026: short, and says there are two shares (in the app, on Google) and that Google decides what each viewer sees.
function SheetUrlHelp() {
  return <div className="space-y-1.5 rounded-lg border border-primary/30 bg-primary-transparent p-4 text-xs text-primary">
    <p>Dán link lấy từ nút <strong>Chia sẻ</strong> → <strong>Sao chép liên kết</strong> của Google Sheet.</p>
    <p className="pt-1 text-sm font-semibold">Có 2 lớp chia sẻ, cần cả hai:</p>
    <ul className="list-inside list-disc space-y-0.5">
      <li><strong>Trong app:</strong> ai mở được tài liệu này.</li>
      <li><strong>Trên Google Sheet:</strong> ai xem hoặc sửa được Sheet.</li>
    </ul>
    <p className="pt-1">Mỗi người thấy Sheet và từng trang trong Sheet theo <strong>tài khoản Google đang đăng nhập trên trình duyệt</strong> của họ.</p>
  </div>
}

// ─── Share dialogs ───────────────────────────────────────────────────────────────────────────────────────────────
function DocShareModal({ doc, people, teams, onChanged, onClose }: { doc: Doc; people: DocPerson[]; teams: DocTeam[]; onChanged: (d: Doc) => void; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  const run = async (p: Promise<Doc>, ok?: string) => { try { const d = await p; onChanged(d); if (ok) toast(ok) } catch (reason) { toast(errorText(reason, 'Lỗi chia sẻ'), 'danger') } }
  const setVis = (v: Visibility) => { void run(docsApi.updateDoc(doc.id, { visibility: v })) }
  const copy = () => { void navigator.clipboard?.writeText(docLink(doc.id)); setCopied(true); window.setTimeout(() => setCopied(false), 2000) }
  return <Modal onClose={onClose} z="z-[100]" className="max-h-[88vh] max-w-lg">
    <ModalHeader title="Chia sẻ tài liệu" subtitle={doc.title} onClose={onClose}/>
    <div className="flex-1 space-y-5 overflow-y-auto p-5">
      <VisibilityPick value={doc.visibility} onChange={setVis}/>
      <div>
        <span className={LABEL}>Link chia sẻ nội bộ</span>
        <div className="flex items-center gap-2 rounded-lg border border-line bg-surface-2 px-3 py-2">
          <span className="shrink-0 text-ink-3">{P(ICON.link)}</span>
          <span className="min-w-0 flex-1 truncate text-xs text-ink-3">{docLink(doc.id)}</span>
          <button type="button" onClick={copy} className={cx('flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium transition', copied ? 'bg-success-transparent text-success' : 'border border-line bg-surface text-ink-2 hover:border-primary hover:text-primary')}>{P(copied ? ICON.check : ICON.copy, 12)}{copied ? 'Đã sao chép' : 'Sao chép'}</button>
        </div>
        <p className="mt-1.5 text-[11px] text-ink-3">Chỉ thành viên nội bộ đăng nhập mới truy cập được</p>
      </div>
      <div>
        <label className={LABEL} htmlFor="doc-share-person">Mời người cụ thể</label>
        <PersonSearch id="doc-share-person" people={people} taken={(doc.shares || []).map((s) => s.shared_with)} onPick={(p) => void run(docsApi.shareDoc(doc.id, p.id, 'view'), `Đã chia sẻ với ${p.full_name}`)}/>
        <div className="mt-3"><PersonList shares={doc.shares || []} withPermission onPermission={(id, p) => void run(docsApi.shareDoc(doc.id, id, p))} onRemove={(id) => void run(docsApi.unshareDoc(doc.id, id), 'Đã gỡ chia sẻ')}/></div>
      </div>
      <TeamShares id="doc-share-team" teams={teams} shares={doc.team_shares || []} onAdd={(t) => void run(docsApi.shareDocTeam(doc.id, t), 'Đã chia sẻ với Team')} onRemove={(t) => void run(docsApi.unshareDocTeam(doc.id, t), 'Đã gỡ chia sẻ Team')}/>
    </div>
  </Modal>
}

function FolderShareModal({ folder, people, teams, onChanged, onClose }: { folder: DocFolder; people: DocPerson[]; teams: DocTeam[]; onChanged: (f: DocFolder) => void; onClose: () => void }) {
  const run = async (p: Promise<DocFolder>, ok?: string) => { try { onChanged(await p); if (ok) toast(ok) } catch (reason) { toast(errorText(reason, 'Lỗi chia sẻ'), 'danger') } }
  return <Modal onClose={onClose} z="z-[100]" className="max-h-[88vh] max-w-lg">
    <ModalHeader title="Chia sẻ thư mục" subtitle={folder.name} onClose={onClose}/>
    <div className="flex-1 space-y-5 overflow-y-auto p-5">
      <VisibilityPick value={folder.visibility} onChange={(v) => void run(docsApi.updateFolder(folder.id, { visibility: v }))}/>
      <div>
        <label className={LABEL} htmlFor="folder-share-person">Mời người cụ thể</label>
        <PersonSearch id="folder-share-person" people={people} taken={(folder.shares || []).map((s) => s.shared_with)} onPick={(p) => void run(docsApi.shareFolder(folder.id, p.id, 'view'), `Đã chia sẻ với ${p.full_name}`)}/>
        <div className="mt-3"><PersonList shares={folder.shares || []} withPermission onPermission={(id, p) => void run(docsApi.shareFolder(folder.id, id, p))} onRemove={(id) => void run(docsApi.unshareFolder(folder.id, id))}/></div>
      </div>
      <TeamShares id="folder-share-team" teams={teams} shares={folder.team_shares || []} onAdd={(t) => void run(docsApi.shareFolderTeam(folder.id, t), 'Đã chia sẻ với Team')} onRemove={(t) => void run(docsApi.unshareFolderTeam(folder.id, t))}/>
    </div>
  </Modal>
}

function FolderModal({ folder, onSaved, onClose }: { folder: DocFolder | null; onSaved: () => void; onClose: () => void }) {
  const [name, setName] = useState(folder?.name || '')
  const [busy, setBusy] = useState(false)
  const save = async () => {
    if (!name.trim()) { toast('Nhập tên thư mục', 'danger'); return }
    setBusy(true)
    try {
      if (folder) await docsApi.updateFolder(folder.id, { name }); else await docsApi.createFolder(name)
      toast(folder ? 'Đã cập nhật thư mục' : 'Đã tạo thư mục'); onSaved(); onClose()
    } catch (reason) { toast(errorText(reason, 'Lỗi lưu thư mục'), 'danger') }
    setBusy(false)
  }
  return <Modal onClose={onClose} z="z-[100]" className="max-w-sm">
    <ModalHeader title={folder ? 'Đổi tên thư mục' : 'Tạo thư mục mới'} onClose={onClose}/>
    <div className="p-5"><label className={LABEL} htmlFor="doc-folder-name">Tên thư mục</label>
      <input id="doc-folder-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void save() }} placeholder="Nhập tên thư mục" className={INP}/></div>
    <div className="flex gap-3 px-5 pb-5"><Button className="flex-1" onClick={onClose}>Huỷ</Button><Button className="flex-1" variant="primary" busy={busy} disabled={!name.trim()} onClick={() => void save()}>{folder ? 'Cập nhật' : 'Tạo'}</Button></div>
  </Modal>
}

function CategoryModal({ category, people, teams, onSaved, onDelete, onClose }: { category: DocCategory | null; people: DocPerson[]; teams: DocTeam[]; onSaved: () => void; onDelete: (c: DocCategory) => void; onClose: () => void }) {
  const [form, setForm] = useState({ name: category?.name || '', icon: category?.icon || '📁', color: category?.color || '#3b82f6' })
  const [tab, setTab] = useState<'info' | 'share'>('info')
  const [full, setFull] = useState<DocCategory | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (category?.can_manage) docsApi.category(category.id).then(setFull).catch(() => {}) }, [category])
  const save = async () => {
    if (!form.name.trim()) { toast('Nhập tên danh mục', 'danger'); return }
    setBusy(true)
    try {
      if (category) await docsApi.updateCategory(category.id, form); else await docsApi.createCategory(form)
      toast(category ? 'Đã cập nhật danh mục' : 'Đã tạo danh mục'); onSaved(); onClose()
    } catch (reason) { toast(errorText(reason, 'Lỗi lưu danh mục'), 'danger') }
    setBusy(false)
  }
  const run = async (p: Promise<DocCategory>) => { try { setFull(await p); onSaved() } catch (reason) { toast(errorText(reason, 'Lỗi chia sẻ'), 'danger') } }
  return <Modal onClose={onClose} z="z-[100]" className="max-h-[88vh] max-w-md">
    <ModalHeader title={category ? 'Sửa danh mục' : 'Tạo danh mục'} onClose={onClose}/>
    {category && <div className="flex border-b border-line px-5">{([['info', 'Thông tin'], ['share', 'Chia sẻ']] as const).map(([k, l]) =>
      <button type="button" key={k} onClick={() => setTab(k)} className={cx('-mb-px cursor-pointer border-b-2 px-4 py-2.5 text-sm font-medium transition-colors', tab === k ? 'border-primary text-primary' : 'border-transparent text-ink-3 hover:text-ink')}>{l}</button>)}</div>}
    <div className="flex-1 space-y-4 overflow-y-auto p-5">
      {tab === 'info' ? <>
        <div><label className={LABEL} htmlFor="doc-cat-name">Tên danh mục</label>
          <input id="doc-cat-name" autoFocus value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="VD: Tài liệu nội bộ, Quy trình..." className={INP}/></div>
        <div><span className={LABEL}>Icon</span><div className="flex flex-wrap gap-1.5">{CATEGORY_ICONS.map((ic) => <button type="button" key={ic} onClick={() => setForm((f) => ({ ...f, icon: ic }))}
          className={cx('grid size-9 cursor-pointer place-items-center rounded-lg border-2 text-lg transition', form.icon === ic ? 'border-primary bg-primary-transparent' : 'border-transparent hover:border-line')}>{ic}</button>)}</div></div>
        <div><span className={LABEL}>Màu sắc</span><div className="flex flex-wrap gap-2">{CATEGORY_COLORS.map((c) => <button type="button" key={c} aria-label={c} onClick={() => setForm((f) => ({ ...f, color: c }))} style={{ backgroundColor: c }}
          className={cx('size-7 cursor-pointer rounded-full border-2 transition', form.color === c ? 'scale-110 border-ink' : 'border-transparent hover:scale-105')}/>)}</div></div>
      </> : full ? <>
        <p className="text-xs text-ink-3">Chưa chia sẻ thì mọi người đều thấy.</p>
        <div><label className={LABEL} htmlFor="cat-share-person">Chia sẻ theo nhân sự</label>
          <PersonSearch id="cat-share-person" people={people} taken={(full.shares || []).map((s) => s.shared_with)} onPick={(p) => void run(docsApi.shareCategory(full.id, p.id))}/>
          <div className="mt-3"><PersonList shares={full.shares || []} withPermission={false} onRemove={(id) => void run(docsApi.unshareCategory(full.id, id))}/></div></div>
        <TeamShares id="cat-share-team" teams={teams} shares={full.team_shares || []} onAdd={(t) => void run(docsApi.shareCategoryTeam(full.id, t))} onRemove={(t) => void run(docsApi.unshareCategoryTeam(full.id, t))}/>
      </> : <p className="py-6 text-center text-sm text-ink-3"><Spin/></p>}
    </div>
    {tab === 'info' && <div className="flex gap-3 px-5 pb-5">
      {category && <Button variant="danger" onClick={() => onDelete(category)}>Xoá</Button>}
      <Button className="flex-1" onClick={onClose}>Huỷ</Button>
      <Button className="flex-1" variant="primary" busy={busy} disabled={!form.name.trim()} onClick={() => void save()}>{category ? 'Cập nhật' : 'Tạo'}</Button>
    </div>}
  </Modal>
}

function BulkShareModal({ count, people, teams, onSubmit, onClose }: { count: number; people: DocPerson[]; teams: DocTeam[]; onSubmit: (v: { user_ids: string[]; team_ids: string[]; permission: Permission }) => void; onClose: () => void }) {
  const [users, setUsers] = useState<Set<string>>(new Set())
  const [teamIds, setTeamIds] = useState<Set<string>>(new Set())
  const [permission, setPermission] = useState<Permission>('view')
  const toggle = (set: Set<string>, id: string) => { const n = new Set(set); if (n.has(id)) n.delete(id); else n.add(id); return n }
  const pickedUsers = people.filter((p) => users.has(p.id))
  return <Modal top onClose={onClose} z="z-[100]" className="max-h-[90vh] max-w-md">
    <ModalHeader title={`Chia sẻ ${count} tài liệu`} subtitle="Thêm người / Team được xem hoặc sửa" onClose={onClose}/>
    <div className="flex-1 space-y-4 overflow-y-auto p-5">
      <div><span className={LABEL}>Quyền</span><div className="inline-flex rounded-lg border border-line p-0.5">{([['view', '👁️ Xem'], ['edit', '✏️ Sửa']] as const).map(([v, l]) =>
        <button type="button" key={v} onClick={() => setPermission(v)} className={cx('cursor-pointer rounded-md px-3 py-1 text-sm', permission === v ? 'bg-primary text-white' : 'text-ink-2 hover:bg-surface-2')}>{l}</button>)}</div>
        <p className="mt-1 text-[11px] text-ink-3">Team luôn được quyền Xem.</p></div>
      <div><span className={LABEL}>Team</span><div className="flex flex-wrap gap-1.5">{teams.map((t) => <button type="button" key={t.id} onClick={() => setTeamIds((s) => toggle(s, t.id))}
        className={cx('cursor-pointer rounded-full border px-3 py-1 text-xs font-medium transition', teamIds.has(t.id) ? 'border-primary bg-primary-transparent text-primary' : 'border-line text-ink-2 hover:border-line-2')}>{t.name}</button>)}</div></div>
      <div><label className={LABEL} htmlFor="bulk-share-q">Nhân viên</label>
        <Combobox
          id="bulk-share-q"
          multiple
          aria-label="Nhân viên"
          placeholder="Tìm tên nhân viên..."
          display=""
          className={cx(INP, 'pr-8 pl-9')}
          value={[...users]}
          groups={[{
            label: 'Nhân viên',
            options: people.map((p) => ({
              value: p.id,
              label: p.full_name,
              hint: p.team_name || undefined,
              keywords: `${p.username} ${p.team_name ?? ''}`,
            })),
          }]}
          onValueChange={(ids) => setUsers(new Set(ids))}
        />
        {pickedUsers.length > 0 && <div className="mt-2 flex flex-wrap gap-1.5">{pickedUsers.map((p) => <button key={p.id} type="button" aria-label={`Bỏ ${p.full_name}`} onClick={() => setUsers((s) => toggle(s, p.id))}
          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-primary bg-primary-transparent pr-1.5 pl-2.5 text-xs font-medium text-primary">{p.full_name}{P(ICON.close, 12)}</button>)}</div>}
      </div>
    </div>
    <div className="flex gap-3 border-t border-line px-5 py-4"><Button className="flex-1" onClick={onClose}>Huỷ</Button>
      <Button className="flex-1" variant="primary" disabled={!users.size && !teamIds.size} onClick={() => onSubmit({ user_ids: [...users], team_ids: [...teamIds], permission })}>Chia sẻ</Button></div>
  </Modal>
}

// ─── Editor overlay ──────────────────────────────────────────────────────────────────────────────────────────────
function DocEditorOverlay({ initial, folders, categories, people, teams, onClose, onDeleted }: {
  initial: Doc; folders: DocFolder[]; categories: DocCategory[]; people: DocPerson[]; teams: DocTeam[]; onClose: () => void; onDeleted: () => void
}) {
  const [doc, setDoc] = useState<Doc>(initial)
  const [title, setTitle] = useState(initial.title || '')
  const [content, setContent] = useState(initial.content || '')
  const [saving, setSaving] = useState(false)
  const [showShare, setShowShare] = useState(false)
  const [showToc, setShowToc] = useState(false)
  const [toc, setToc] = useState<TocItem[]>([])
  const [sheetModal, setSheetModal] = useState(false)
  const [sheetUrl, setSheetUrl] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [confirm, confirmDialog] = useConfirm()
  const timer = useRef<number | undefined>(undefined)
  const pending = useRef<{ title: string; content: string } | null>(null)
  const owner = !!doc.is_owner
  const canEdit = owner || doc.share_permission === 'edit'
  const sheet = doc.doc_type === 'gsheet' ? parseGsheet(content) : null
  const ownFolders = folders.filter((f) => f.is_owner)

  const save = useCallback(async (patch: Parameters<typeof docsApi.updateDoc>[1], quiet = true) => {
    setSaving(true)
    try { const d = await docsApi.updateDoc(doc.id, patch); setDoc((cur) => ({ ...d, content: cur.content })); if (!quiet) toast('Đã lưu') }
    catch (reason) { toast(errorText(reason, 'Lỗi lưu tài liệu'), 'danger') }
    setSaving(false)
  }, [doc.id])
  const flush = useCallback(() => {
    window.clearTimeout(timer.current)
    const p = pending.current
    pending.current = null
    if (p && canEdit) void save(p)
  }, [canEdit, save])
  // Auto-save 2 s after the last keystroke (work.mrecom), and on close.
  const onContent = (html: string) => {
    setContent(html)
    pending.current = { title, content: html }
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(flush, 2000)
  }
  useEffect(() => () => window.clearTimeout(timer.current), [])
  useEffect(() => {
    if (doc.doc_type !== 'richtext') { setToc([]); return }
    const t = window.setTimeout(() => setToc(parseTOC(content)), 400)
    return () => window.clearTimeout(t)
  }, [content, doc.doc_type])
  useEffect(() => { setLoaded(false) }, [sheet?.sheetId])

  const close = () => { flush(); onClose() }
  const blurTitle = () => { if (canEdit && title !== doc.title) { pending.current = null; void save({ title, ...(doc.doc_type === 'richtext' ? { content } : {}) }) } }
  const scrollTo = (item: TocItem) => {
    const all = document.querySelectorAll('.doc-prosemirror .ProseMirror :is(h1,h2,h3,h4)')
    all[item.idx]?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  const convert = async (target: DocType) => {
    if (target === doc.doc_type) return
    const ok = await confirm(target === 'gsheet' ? 'Chuyển sang Google Sheet? Nội dung văn bản hiện tại sẽ bị xoá.' : 'Chuyển sang Văn bản? Link Google Sheet sẽ không còn được nhúng.', { confirmLabel: 'Chuyển' })
    if (!ok) return
    try {
      const d = await docsApi.updateDoc(doc.id, { doc_type: target, title })
      setDoc(d); setContent(d.content || '')
      if (target === 'gsheet') { setSheetUrl(''); setSheetModal(true); toast('Đã chuyển sang Google Sheet — nhập URL để nhúng') } else toast('Đã chuyển sang Văn bản')
    } catch (reason) { toast(errorText(reason, 'Lỗi chuyển loại'), 'danger') }
  }
  const submitSheet = async () => {
    const url = sheetUrl.trim()
    const sheetId = extractSheetId(url)
    if (!sheetId || !url.startsWith('https://docs.google.com/')) { toast('URL không hợp lệ. Dán URL có dạng https://docs.google.com/spreadsheets/d/...', 'danger'); return }
    const prev = parseGsheet(content)
    const history = [...prev.history, ...(prev.url && prev.sheetId ? [{ url: prev.url, sheetId: prev.sheetId, changedAt: new Date().toISOString() }] : [])]
    const next = JSON.stringify({ sheetId, url, history })
    try {
      const d = await docsApi.updateDoc(doc.id, { content: next, title })
      setDoc(d); setContent(d.content || next); setSheetModal(false)
      toast(prev.url ? 'Đã cập nhật URL (URL cũ đã được lưu vào lịch sử)' : 'Đã lưu URL')
    } catch (reason) { toast(errorText(reason, 'Lỗi lưu URL'), 'danger') }
  }
  const remove = async () => {
    if (!await confirm('Xoá tài liệu này?', { confirmLabel: 'Xoá', danger: true })) return
    try { window.clearTimeout(timer.current); pending.current = null; await docsApi.deleteDoc(doc.id); toast('Đã xoá'); onDeleted() }
    catch (reason) { toast(errorText(reason, 'Lỗi xoá'), 'danger') }
  }
  const sel = 'h-8 rounded-lg! border-line! px-2 py-1.5 text-sm text-ink-2'
  const selWrap = 'max-sm:hidden shrink-0 sm:inline-flex'
  const shareCount = (doc.shares?.length || 0) + (doc.team_shares?.length || 0)

  return <div className="fixed inset-0 z-[75] flex flex-col bg-surface">
    <div className="flex shrink-0 items-center gap-2 border-b border-line bg-surface px-3 py-3 shadow-xs sm:px-4">
      <button type="button" onClick={close} aria-label="Đóng tài liệu" className="shrink-0 cursor-pointer rounded-lg p-2 text-ink-2 transition hover:bg-surface-2">{P(ICON.back, 20)}</button>
      <input aria-label="Tiêu đề tài liệu" className="min-w-0 flex-1 border-0! bg-transparent text-base font-bold text-ink shadow-none! outline-none! sm:text-lg" value={title} onChange={(e) => setTitle(e.target.value)} onBlur={blurTitle} placeholder="Tiêu đề tài liệu..." readOnly={!canEdit}/>
      {owner && <Select aria-label="Loại tài liệu" title="Chuyển loại tài liệu" value={doc.doc_type} onChange={(e) => void convert(e.target.value as DocType)} wrapperClassName={selWrap} className={sel}>
        <option value="richtext">📝 Văn bản</option><option value="gsheet">🔗 Google Sheet</option></Select>}
      {owner && <Select aria-label="Danh mục" value={doc.category_id || ''} onChange={(e) => void save({ category_id: e.target.value || null })} wrapperClassName={selWrap} className={sel}>
        <option value="">Không có danh mục</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.icon} {c.name}</option>)}</Select>}
      {owner && ownFolders.length > 0 && <Select aria-label="Thư mục" value={doc.folder_id || ''} onChange={(e) => void save({ folder_id: e.target.value || null }, false)} wrapperClassName={selWrap} className={sel}>
        <option value="">📁 Chưa có thư mục</option>{ownFolders.map((f) => <option key={f.id} value={f.id}>📁 {f.name}</option>)}</Select>}
      {canEdit && <span className={cx('hidden shrink-0 items-center gap-1 text-xs whitespace-nowrap sm:flex', saving ? 'text-warning' : 'text-success')}>{saving ? <><Spin className="size-3"/>Lưu...</> : <>{P(ICON.check, 12)}Đã lưu</>}</span>}
      {doc.doc_type === 'richtext' && toc.length > 0 && <button type="button" onClick={() => setShowToc((v) => !v)} title={showToc ? 'Ẩn mục lục' : 'Hiện mục lục'}
        className={cx('hidden shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border p-2 text-sm transition sm:flex', showToc ? 'border-primary bg-primary-transparent text-primary' : 'border-transparent text-ink-3 hover:bg-surface-2')}>{P(ICON.toc)}<span className="hidden text-xs font-medium md:inline">Mục lục</span></button>}
      {owner ? <>
        <Button size="sm" variant="secondary" onClick={() => setShowShare(true)} className="shrink-0">{P(ICON.share)}<span className="hidden sm:inline">Chia sẻ</span>{shareCount > 0 && <span className="grid size-4 place-items-center rounded-full bg-success text-[10px] text-white">{shareCount}</span>}</Button>
        <button type="button" onClick={() => void remove()} aria-label="Xoá tài liệu" title="Xoá" className="shrink-0 cursor-pointer rounded-lg p-2 text-ink-3 transition hover:bg-danger-transparent hover:text-danger">{P(ICON.trash)}</button>
      </> : <span className="shrink-0 rounded-lg bg-surface-2 px-2 py-1 text-xs text-ink-3">{doc.share_permission === 'edit' ? '✏️ Chỉnh sửa' : '👁️ Chỉ xem'}</span>}
    </div>

    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {sheet ? (sheet.sheetId ? <>
        <div className="flex flex-wrap items-center gap-2 border-b border-success/20 bg-success-transparent px-4 py-2 text-sm">
          <span className="flex items-center gap-1.5 text-xs text-success"><span>🔗</span><span className="font-medium">Google Sheet</span><span className="opacity-60">•</span><span className="max-w-[200px] truncate font-mono text-[11px]">{sheet.sheetId}</span></span>
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            {sheet.url && <a href={sheet.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 rounded-lg border border-success/30 bg-surface px-3 py-1.5 text-xs font-medium text-success transition hover:bg-success-transparent">{P(ICON.external, 14)}Mở trên Google</a>}
            <button type="button" onClick={() => { setLoaded(false); const f = document.querySelector<HTMLIFrameElement>('iframe[data-gsheet]'); if (f) f.src = f.src }} className="flex cursor-pointer items-center gap-1 rounded-lg border border-success/30 bg-surface px-3 py-1.5 text-xs font-medium text-success transition hover:bg-success-transparent">{P(ICON.restore, 14)}Tải lại</button>
            {owner && <button type="button" onClick={() => { setSheetUrl(sheet.url || ''); setSheetModal(true) }} className="flex cursor-pointer items-center gap-1 rounded-lg border border-success/30 bg-surface px-3 py-1.5 text-xs font-medium text-success transition hover:bg-success-transparent">{P(ICON.edit, 14)}Đổi URL</button>}
          </div>
        </div>
        <div className="relative flex-1 bg-surface-2">
          <iframe data-gsheet key={sheet.sheetId} src={embedUrl(sheet.sheetId)} onLoad={() => setLoaded(true)} title="Google Sheet" className="size-full border-0" allow="clipboard-read; clipboard-write"/>
          {!loaded && <div className="pointer-events-none absolute inset-0 grid place-items-center bg-surface/80"><div className="text-center text-ink-3"><Spin className="mx-auto mb-2 size-8 text-success"/><p className="text-sm">Đang tải sheet…</p></div></div>}
        </div>
      </> : <div className="grid flex-1 place-items-center p-8"><div className="max-w-md text-center">
        <div className="mb-4 text-6xl">🔗</div>
        <p className="mb-2 font-semibold text-ink">Tài liệu này chưa có URL Google Sheet</p>
        
        {owner && <Button variant="primary" onClick={() => { setSheetUrl(''); setSheetModal(true) }}>+ Thêm URL Google Sheet</Button>}
      </div></div>) : <div className="flex min-h-0 flex-1 overflow-hidden">
        {showToc && toc.length > 0 && <nav aria-label="Mục lục" className="hidden w-52 shrink-0 flex-col overflow-y-auto border-r border-line bg-surface-2/60 pt-4 pb-8 md:flex xl:w-60">
          <p className="mb-2 px-4 text-[10px] font-bold tracking-widest text-ink-3 uppercase">Mục lục</p>
          {toc.map((item, i) => <button type="button" key={i} onClick={() => scrollTo(item)} title={item.text} style={{ paddingLeft: 12 + (item.level - 1) * 10 }}
            className={cx('flex w-full cursor-pointer items-start gap-1.5 py-1.5 pr-3 text-left text-[13px] leading-snug transition-colors hover:bg-primary-transparent hover:text-primary', item.level === 1 ? 'font-semibold text-ink' : item.level === 2 ? 'font-medium text-ink-2' : 'text-ink-3')}>
            {item.level >= 3 && <span className="mt-[7px] inline-block size-1 shrink-0 rounded-full bg-line-2"/>}<span className="truncate">{item.text}</span></button>)}
        </nav>}
        <div className="flex min-w-0 flex-1 flex-col overflow-y-auto"><RichEditor docId={doc.id} content={initial.doc_type === 'richtext' && initial.id === doc.id && doc.doc_type === initial.doc_type ? initial.content || '' : content} readOnly={!canEdit} onChange={onContent}/></div>
      </div>}
    </div>

    {sheetModal && <Modal onClose={() => setSheetModal(false)} z="z-[100]" className="max-w-lg">
      <ModalHeader title={sheet?.url ? 'Đổi URL Google Sheet' : 'Nhúng Google Sheet'} onClose={() => setSheetModal(false)}/>
      <div className="space-y-4 p-5">
        <div><label className={LABEL} htmlFor="doc-sheet-url">URL Google Sheet</label>
          <input id="doc-sheet-url" type="url" autoFocus value={sheetUrl} onChange={(e) => setSheetUrl(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void submitSheet() }} placeholder="https://docs.google.com/spreadsheets/d/..." className={cx(INP, 'font-mono')}/></div>
        <SheetUrlHelp/>
        {!!sheet?.history.length && <details className="text-xs text-ink-3"><summary className="cursor-pointer hover:text-ink">Lịch sử URL cũ ({sheet.history.length})</summary>
          <ul className="mt-2 max-h-32 space-y-1 overflow-y-auto">{sheet.history.map((h, i) => <li key={i} className="rounded-lg bg-surface-2 p-2"><p className="truncate font-mono text-[11px]">{h.url}</p><p className="text-[10px]">{h.changedAt ? new Date(h.changedAt).toLocaleString('vi-VN') : ''}</p></li>)}</ul></details>}
        <div className="flex justify-end gap-2 pt-2"><Button onClick={() => setSheetModal(false)}>Huỷ</Button><Button variant="primary" onClick={() => void submitSheet()}>{sheet?.url ? 'Lưu URL mới' : 'Lưu URL'}</Button></div>
      </div>
    </Modal>}
    {showShare && <DocShareModal doc={doc} people={people} teams={teams} onChanged={(d) => setDoc((cur) => ({ ...d, content: cur.content }))} onClose={() => setShowShare(false)}/>}
    {confirmDialog}
  </div>
}

// ─── Page ────────────────────────────────────────────────────────────────────────────────────────────────────────
export function DocsWorkspace({ session, target }: { session: Session; target?: { uuid: string; revision: number } | null }) {
  void session
  const [docs, setDocs] = useState<Doc[]>([])
  const [categories, setCategories] = useState<DocCategory[]>([])
  const [folders, setFolders] = useState<DocFolder[]>([])
  const [people, setPeople] = useState<DocPerson[]>([])
  const [teams, setTeams] = useState<DocTeam[]>([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['key']>('all')
  const [activeCat, setActiveCat] = useState<string | null>(null)
  const [activeFolder, setActiveFolder] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [view, setView] = useState<'list' | 'grid'>(() => { try { return window.localStorage.getItem('docs_view') === 'grid' ? 'grid' : 'list' } catch { return 'list' } })
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [page, setPage] = useState(1)
  const [bulkBusy, setBulkBusy] = useState(false)
  const [bulkShare, setBulkShare] = useState(false)
  const [open, setOpen] = useState<Doc | null>(null)
  const [typePicker, setTypePicker] = useState(false)
  const [newSheet, setNewSheet] = useState(false)
  const [newSheetUrl, setNewSheetUrl] = useState('')
  const [folderModal, setFolderModal] = useState<DocFolder | 'new' | null>(null)
  const [folderShare, setFolderShare] = useState<DocFolder | null>(null)
  const [catModal, setCatModal] = useState<DocCategory | 'new' | null>(null)
  const [mobileSide, setMobileSide] = useState(false)
  const [confirm, confirmDialog] = useConfirm()
  const seq = useRef(0)

  const load = useCallback(async (o: { q?: string; f?: string; cat?: string | null; folder?: string | null } = {}) => {
    const q = o.q ?? search, f = o.f ?? filter, cat = o.cat !== undefined ? o.cat : activeCat, folder = o.folder !== undefined ? o.folder : activeFolder
    const params: Record<string, string> = { filter: f }
    if (folder) params.folder_id = folder; else if (cat) params.category_id = cat
    if (q.trim()) params.search = q.trim()
    const mine = ++seq.current
    setLoading(true)
    try {
      const [d, c] = await Promise.all([docsApi.docs(params), docsApi.categories()])
      if (mine !== seq.current) return
      setDocs(d); setCategories(c); setSelected(new Set()); setPage(1)
    } catch (reason) { if (mine === seq.current) toast(errorText(reason, 'Lỗi tải tài liệu'), 'danger') }
    if (mine === seq.current) setLoading(false)
  }, [search, filter, activeCat, activeFolder])
  const loadFolders = useCallback(() => docsApi.folders().then(setFolders).catch(() => {}), [])

  useEffect(() => {
    void load(); void loadFolders()
    docsApi.people().then(setPeople).catch(() => {})
    docsApi.teams().then(setTeams).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const openDoc = useCallback(async (id: string) => {
    try { setOpen(await docsApi.doc(id)) } catch (reason) { toast(errorText(reason, 'Không thể mở tài liệu'), 'danger') }
  }, [])
  // Deep link (?workspace=documents&doc=<id>) and notification target.
  useEffect(() => { const id = urlDoc(); if (id) { dropUrlDoc(); void openDoc(id) } }, [openDoc])
  useEffect(() => { if (target?.uuid) void openDoc(target.uuid) }, [target, openDoc])

  const pickFilter = (f: (typeof FILTERS)[number]['key']) => { setFilter(f); setActiveCat(null); setActiveFolder(null); setMobileSide(false); void load({ f, cat: null, folder: null }) }
  const pickCat = (id: string) => { const next = id === activeCat ? null : id; setActiveCat(next); setActiveFolder(null); setMobileSide(false); void load({ cat: next, folder: null }) }
  const pickFolder = (id: string) => { const next = id === activeFolder ? null : id; setActiveFolder(next); setActiveCat(null); setMobileSide(false); void load({ folder: next, cat: null }) }
  const searchTimer = useRef<number | undefined>(undefined)
  const onSearch = (q: string) => { setSearch(q); window.clearTimeout(searchTimer.current); searchTimer.current = window.setTimeout(() => void load({ q }), 300) }
  const switchView = (v: 'list' | 'grid') => { setView(v); try { window.localStorage.setItem('docs_view', v) } catch { /* this page only */ } }

  const createRich = async () => {
    try { const d = await docsApi.createDoc({ title: 'Tài liệu mới', doc_type: 'richtext', category_id: activeCat, folder_id: activeFolder && folders.find((f) => f.id === activeFolder)?.is_owner ? activeFolder : null }); setTypePicker(false); setOpen(d) }
    catch (reason) { toast(errorText(reason, 'Lỗi tạo tài liệu'), 'danger') }
  }
  const createSheet = async () => {
    const url = newSheetUrl.trim()
    const sheetId = extractSheetId(url)
    if (!sheetId || !url.startsWith('https://docs.google.com/')) { toast('URL không hợp lệ. Dán URL có dạng https://docs.google.com/spreadsheets/d/...', 'danger'); return }
    try {
      const d = await docsApi.createDoc({ title: 'Google Sheet', doc_type: 'gsheet', content: JSON.stringify({ sheetId, url, history: [] }), category_id: activeCat, folder_id: activeFolder && folders.find((f) => f.id === activeFolder)?.is_owner ? activeFolder : null })
      setNewSheet(false); setNewSheetUrl(''); setOpen(d)
    } catch (reason) { toast(errorText(reason, 'Lỗi tạo tài liệu'), 'danger') }
  }
  const closeDoc = () => { setOpen(null); void load(); void loadFolders() }

  const deleteFolder = async (f: DocFolder) => {
    if (!await confirm('Xoá thư mục? Tài liệu bên trong sẽ không bị xoá.', { confirmLabel: 'Xoá', danger: true })) return
    try { await docsApi.deleteFolder(f.id); toast('Đã xoá thư mục'); if (activeFolder === f.id) { setActiveFolder(null); void load({ folder: null }) } void loadFolders() }
    catch (reason) { toast(errorText(reason, 'Lỗi xoá'), 'danger') }
  }
  const openFolderShare = async (f: DocFolder) => { try { setFolderShare(await docsApi.folder(f.id)) } catch (reason) { toast(errorText(reason, 'Không thể mở chia sẻ'), 'danger') } }
  const deleteCat = async (c: DocCategory) => {
    if (!await confirm('Xoá danh mục? Tài liệu vẫn được giữ lại.', { confirmLabel: 'Xoá', danger: true })) return
    try { await docsApi.deleteCategory(c.id); setCatModal(null); if (activeCat === c.id) setActiveCat(null); void load({ cat: activeCat === c.id ? null : activeCat }) }
    catch (reason) { toast(errorText(reason, 'Lỗi xoá'), 'danger') }
  }

  const paged = useMemo(() => docs.slice((page - 1) * PER_PAGE, page * PER_PAGE), [docs, page])
  const toggleSel = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const runBulk = async (action: 'archive' | 'unarchive' | 'delete' | 'share', value?: { user_ids: string[]; team_ids: string[]; permission: Permission }, ask?: string) => {
    if (ask && !await confirm(ask, { confirmLabel: action === 'delete' ? 'Xoá' : 'Đồng ý', danger: action === 'delete' })) return
    setBulkBusy(true)
    try {
      const r = await docsApi.bulk([...selected], action, value)
      if (r.failed.length) toast(`${r.ok} tài liệu OK, ${r.failed.length} bỏ qua: ${r.failed[0].reason}`, 'danger')
      else toast(`${{ archive: 'Đã lưu trữ', unarchive: 'Đã khôi phục', delete: 'Đã xoá', share: 'Đã chia sẻ' }[action]} ${r.ok} tài liệu`)
      setBulkShare(false); await load(); void loadFolders()
    } catch (reason) { toast(errorText(reason, 'Lỗi thao tác hàng loạt'), 'danger') }
    setBulkBusy(false)
  }

  const typeBadge = (d: Doc) => <span className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap', d.doc_type === 'gsheet' ? 'bg-success-transparent text-success' : 'bg-primary-transparent text-primary')}>{d.doc_type === 'gsheet' ? '🔗 Google Sheet' : '📝 Văn bản'}</span>
  const catBadge = (d: Doc) => d.category_name ? <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap text-white" style={{ backgroundColor: d.category_color || '#3b82f6' }}>{d.category_icon} {d.category_name}</span> : <span className="text-ink-3">—</span>
  const visIcon = (d: Doc) => d.visibility === 'public' ? <span title="Công khai">🌐</span> : d.visibility === 'shared' ? <span title="Đã chia sẻ">🔗</span> : null
  const previewOf = (d: Doc) => d.preview || (d.doc_type === 'gsheet' ? 'Chưa có URL' : 'Trống...')

  const sidebar = (onClose?: () => void) => <>
    <div className="flex items-center justify-between border-b border-line p-4">
      <div><h2 className="text-base font-bold text-ink">Tài liệu</h2></div>
      {onClose && <button type="button" aria-label="Đóng" onClick={onClose} className="cursor-pointer text-ink-3 hover:text-ink md:hidden">{P(ICON.close)}</button>}
    </div>
    <div className="space-y-0.5 p-3">{FILTERS.map((f) => <button type="button" key={f.key} onClick={() => pickFilter(f.key)}
      className={cx('flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition', filter === f.key && !activeCat && !activeFolder ? 'bg-primary-transparent font-medium text-primary' : 'text-ink-2 hover:bg-surface-2')}><span>{f.icon}</span>{f.label}</button>)}</div>
    <div className="flex-1 space-y-3 overflow-y-auto px-3 pt-1 pb-2">
      <div>
        <div className="mb-1 flex items-center justify-between px-3"><p className="text-xs font-semibold tracking-wider text-ink-3 uppercase">Thư mục</p>
          <button type="button" onClick={() => setFolderModal('new')} title="Tạo thư mục mới" aria-label="Tạo thư mục mới" className="cursor-pointer rounded p-0.5 text-ink-3 transition hover:text-primary">{P(ICON.plus, 14)}</button></div>
        <div className="space-y-0.5">
          {folders.length === 0 && <p className="px-3 py-1 text-xs text-ink-3">Chưa có thư mục</p>}
          {folders.map((f) => <div key={f.id} className="group relative">
            <button type="button" onClick={() => pickFolder(f.id)} className={cx('flex w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition', activeFolder === f.id ? 'bg-warning-transparent font-medium text-warning' : 'text-ink-2 hover:bg-surface-2')}>
              <span className="shrink-0 text-base">{f.visibility === 'public' ? '🌐' : f.visibility === 'shared' ? '🔗' : '📁'}</span>
              <span className="flex-1 truncate">{f.name}</span>
              <span className={cx('text-xs text-ink-3', !!f.is_owner && 'group-focus-within:hidden group-hover:hidden')}>{f.doc_count || 0}</span>
            </button>
            {!!f.is_owner && <span className="absolute top-1/2 right-2 hidden -translate-y-1/2 items-center gap-0.5 group-focus-within:flex group-hover:flex">
              <button type="button" onClick={() => void openFolderShare(f)} title="Chia sẻ" aria-label="Chia sẻ thư mục" className="cursor-pointer rounded p-0.5 text-ink-3 hover:text-primary">{P(ICON.share, 12)}</button>
              <button type="button" onClick={() => setFolderModal(f)} title="Đổi tên" aria-label="Đổi tên thư mục" className="cursor-pointer rounded p-0.5 text-ink-3 hover:text-ink">{P(ICON.edit, 12)}</button>
              <button type="button" onClick={() => void deleteFolder(f)} title="Xoá" aria-label="Xoá thư mục" className="cursor-pointer rounded p-0.5 text-ink-3 hover:text-danger">{P(ICON.trash, 12)}</button>
            </span>}
          </div>)}
        </div>
      </div>
      <div>
        <p className="mb-1 px-3 text-xs font-semibold tracking-wider text-ink-3 uppercase">Danh mục</p>
        <div className="space-y-0.5">{categories.map((c) => <div key={c.id} className="group relative">
          <button type="button" onClick={() => pickCat(c.id)} className={cx('flex w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition', activeCat === c.id ? 'bg-primary-transparent font-medium text-primary' : 'text-ink-2 hover:bg-surface-2')}>
            <span className="shrink-0">{c.icon}</span><span className="flex-1 truncate">{c.name}</span>
            {!!c.is_restricted && <span className="text-[10px] text-ink-3" title="Giới hạn người xem">🔒</span>}
            <span className={cx('text-xs text-ink-3', !!c.can_manage && 'group-focus-within:hidden group-hover:hidden')}>{c.doc_count ?? 0}</span>
          </button>
          {!!c.can_manage && <button type="button" onClick={() => setCatModal(c)} title="Sửa danh mục" aria-label="Sửa danh mục" className="absolute top-1/2 right-2 hidden -translate-y-1/2 cursor-pointer rounded p-0.5 text-ink-3 group-focus-within:block group-hover:block hover:text-ink">{P(ICON.edit, 12)}</button>}
        </div>)}</div>
      </div>
    </div>
    <div className="border-t border-line p-3"><button type="button" onClick={() => setCatModal('new')} className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm text-ink-3 transition hover:bg-surface-2">{P(ICON.plus)}Thêm danh mục</button></div>
  </>

  const chip = filter !== 'all' || activeCat || activeFolder
  return <div className="flex h-[calc(100dvh-7rem)] min-h-[520px] max-md:h-[calc(100dvh-var(--dx-top)-var(--dx-bottom)-40px)] max-md:min-h-[420px] overflow-hidden rounded-card border border-line bg-surface-2 shadow-card">
    <aside className="hidden w-60 shrink-0 flex-col border-r border-line bg-surface md:flex">{sidebar()}</aside>
    {mobileSide && <div className="fixed inset-0 z-[72] md:hidden"><button type="button" aria-label="Đóng" className="absolute inset-0 border-0 bg-black/40" onClick={() => setMobileSide(false)}/>
      <aside className="absolute inset-y-0 left-0 flex w-64 flex-col bg-surface shadow-pop">{sidebar(() => setMobileSide(false))}</aside></div>}

    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex items-center gap-2.5 border-b border-line bg-surface px-4 py-3">
        <button type="button" aria-label="Mở danh mục" onClick={() => setMobileSide(true)} className="shrink-0 cursor-pointer rounded-lg p-2 text-ink-2 hover:bg-surface-2 md:hidden">{P(ICON.menu, 20)}</button>
        <div className="relative flex-1"><span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3">{P(ICON.search, 15)}</span>
          <input aria-label="Tìm tài liệu" value={search} onChange={(e) => onSearch(e.target.value)} placeholder="Tìm tài liệu..." className={cx(INP, 'pl-9!')}/></div>
        <div className="inline-flex shrink-0 rounded-lg border border-line p-0.5">
          <button type="button" onClick={() => switchView('grid')} title="Dạng lưới" aria-label="Dạng lưới" aria-pressed={view === 'grid'} className={cx('cursor-pointer rounded-md p-1.5', view === 'grid' ? 'bg-surface-2 text-ink' : 'text-ink-3 hover:text-ink')}>{P(ICON.grid, 15)}</button>
          <button type="button" onClick={() => switchView('list')} title="Dạng danh sách" aria-label="Dạng danh sách" aria-pressed={view === 'list'} className={cx('cursor-pointer rounded-md p-1.5', view === 'list' ? 'bg-surface-2 text-ink' : 'text-ink-3 hover:text-ink')}>{P(ICON.rows, 15)}</button>
        </div>
        <Button variant="primary" onClick={() => setTypePicker(true)} className="shrink-0">{P(ICON.plus, 15)}<span className="hidden sm:inline">Tạo tài liệu</span><span className="sm:hidden">Tạo</span></Button>
      </div>

      {chip && <div className="flex items-center gap-2 border-b border-primary/30 bg-primary-transparent px-4 py-2 text-sm text-primary">
        {filter !== 'all' && <span>📂 {FILTERS.find((f) => f.key === filter)?.label}</span>}
        {activeFolder && <span>📁 {folders.find((f) => f.id === activeFolder)?.name}</span>}
        {activeCat && <span>{categories.find((c) => c.id === activeCat)?.icon} {categories.find((c) => c.id === activeCat)?.name}</span>}
        <button type="button" onClick={() => pickFilter('all')} className="ml-auto cursor-pointer text-xs">Xoá lọc ✕</button>
      </div>}

      <div className="flex-1 overflow-y-auto p-4 sm:p-5">
        {loading ? <div className="grid h-40 place-items-center"><Spin className="size-8 text-primary"/></div>
          : docs.length === 0 ? <div className="py-20 text-center text-ink-3"><div className="mb-3 text-5xl">📄</div><p className="font-medium">Chưa có tài liệu nào</p></div>
          : view === 'list' ? <div className="overflow-hidden rounded-card border border-line bg-surface">
            <div className="overflow-x-auto"><table className="w-full text-sm">
              <thead><tr className="border-b border-line bg-surface-2/60 text-left text-xs font-semibold text-ink-3">
                <th className="w-9 py-2.5 pl-4"><input type="checkbox" aria-label="Chọn tất cả trang này" className="size-4 cursor-pointer" checked={paged.length > 0 && paged.every((d) => selected.has(d.id))}
                  onChange={(e) => setSelected((s) => { const n = new Set(s); paged.forEach((d) => { if (e.target.checked) n.add(d.id); else n.delete(d.id) }); return n })}/></th>
                <th className="px-2 py-2.5">Tài liệu</th><th className="hidden px-2 md:table-cell">Loại</th><th className="hidden px-2 md:table-cell">Danh mục</th>
                <th className="hidden px-2 lg:table-cell">Thư mục</th><th className="px-2">Người tạo</th><th className="hidden px-2 sm:table-cell">Quyền</th><th className="pr-4 text-right">Cập nhật</th>
              </tr></thead>
              <tbody>{paged.map((d) => <tr key={d.id} onClick={() => void openDoc(d.id)} className={cx('cursor-pointer border-b border-line last:border-0 hover:bg-surface-2', selected.has(d.id) && 'bg-primary-transparent')}>
                <td className="py-2.5 pl-4" onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label={`Chọn ${d.title}`} className="size-4 cursor-pointer" checked={selected.has(d.id)} onChange={() => toggleSel(d.id)}/></td>
                <td className="max-w-[420px] px-2 py-2.5"><div className="truncate font-semibold text-ink">{d.title}</div><div className={cx('truncate text-xs text-ink-3', d.doc_type === 'gsheet' && 'font-mono')}>{previewOf(d)}</div></td>
                <td className="hidden px-2 md:table-cell">{typeBadge(d)}</td>
                <td className="hidden px-2 md:table-cell">{catBadge(d)}</td>
                <td className="hidden px-2 whitespace-nowrap text-ink-3 lg:table-cell">{d.folder_name ? `📁 ${d.folder_name}` : '—'}</td>
                <td className="px-2 whitespace-nowrap"><div className="flex items-center gap-2"><Initial name={d.author_name} size="size-6"/><span className="max-w-[140px] truncate text-ink-2">{d.author_name}</span></div></td>
                <td className="hidden px-2 text-xs whitespace-nowrap sm:table-cell">{visIcon(d)} {d.is_owner ? <span className="text-ink-3">Chủ sở hữu</span> : <span className="rounded-full bg-surface-2 px-2 py-0.5 text-ink-2">{d.share_permission === 'edit' ? '✏️ Sửa' : '👁️ Xem'}</span>}</td>
                <td className="pr-4 text-right text-xs whitespace-nowrap text-ink-3">{formatDate(d.updated_at)}</td>
              </tr>)}</tbody>
            </table></div>
            <Pagination page={page} perPage={PER_PAGE} total={docs.length} onPage={setPage} onPerPage={() => {}}/>
          </div>
          : <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3 xl:grid-cols-4">{docs.map((d) => <button type="button" key={d.id} onClick={() => void openDoc(d.id)}
            className="flex cursor-pointer flex-col rounded-card border border-line bg-surface p-4 text-left transition hover:border-primary hover:shadow-card">
            <div className="mb-3 flex flex-wrap items-center gap-1.5">{typeBadge(d)}{d.category_name && catBadge(d)}</div>
            <h3 className="mb-2 line-clamp-2 flex-1 text-sm leading-snug font-semibold text-ink">{d.title}</h3>
            <p className={cx('mb-3 line-clamp-2 text-xs text-ink-3', d.doc_type === 'gsheet' && 'font-mono')}>{previewOf(d)}</p>
            <div className="mt-auto flex w-full items-center justify-between border-t border-line pt-2">
              <span className="flex min-w-0 items-center gap-1.5"><Initial name={d.author_name} size="size-5"/><span className="max-w-[80px] truncate text-xs text-ink-3">{d.author_name}</span></span>
              <span className="flex items-center gap-1.5 text-xs">{visIcon(d)}{d.folder_id && <span title={d.folder_name || ''}>📁</span>}{!d.is_owner && <span className="rounded-full bg-surface-2 px-1.5 py-0.5 text-ink-3">{d.share_permission === 'edit' ? '✏️' : '👁️'}</span>}<span className="text-ink-3">{formatDate(d.updated_at)}</span></span>
            </div>
          </button>)}</div>}
      </div>
    </div>

    {selected.size > 0 && !open && <div className="fixed bottom-5 left-1/2 z-[60] flex -translate-x-1/2 items-center gap-1 rounded-lg bg-ink py-2 pr-2 pl-4 text-white shadow-pop">
      <span className="mr-2 text-sm font-semibold">{selected.size} đã chọn</span>
      {filter !== 'archived' && <button type="button" disabled={bulkBusy} onClick={() => setBulkShare(true)} className="flex cursor-pointer items-center gap-1 rounded-md px-2.5 py-1.5 text-sm hover:bg-white/15">{P(ICON.share, 14)}Chia sẻ</button>}
      {filter === 'archived'
        ? <button type="button" disabled={bulkBusy} onClick={() => void runBulk('unarchive')} className="flex cursor-pointer items-center gap-1 rounded-md px-2.5 py-1.5 text-sm hover:bg-white/15">{P(ICON.restore, 14)}Khôi phục</button>
        : <button type="button" disabled={bulkBusy} onClick={() => void runBulk('archive', undefined, `Lưu trữ ${selected.size} tài liệu? (vẫn xem lại được ở mục Lưu trữ)`)} className="flex cursor-pointer items-center gap-1 rounded-md px-2.5 py-1.5 text-sm hover:bg-white/15">{P(ICON.archive, 14)}Lưu trữ</button>}
      <button type="button" disabled={bulkBusy} onClick={() => void runBulk('delete', undefined, `Xoá vĩnh viễn ${selected.size} tài liệu? Không khôi phục được.`)} className="flex cursor-pointer items-center gap-1 rounded-md px-2.5 py-1.5 text-sm text-red-300 hover:bg-white/15">{P(ICON.trash, 14)}Xoá</button>
      <span className="mx-1 h-5 w-px bg-white/20"/>
      <button type="button" onClick={() => setSelected(new Set())} title="Bỏ chọn" aria-label="Bỏ chọn" className="cursor-pointer rounded-md p-1.5 hover:bg-white/15">{P(ICON.close, 14)}</button>
    </div>}

    {typePicker && <Modal onClose={() => setTypePicker(false)} z="z-[90]" className="max-w-md">
      <ModalHeader title="Chọn loại tài liệu" onClose={() => setTypePicker(false)}/>
      <div className="grid grid-cols-1 gap-3 p-5 sm:grid-cols-2">
        <button type="button" onClick={() => void createRich()} className="group flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-line p-5 text-center transition hover:border-primary hover:bg-primary-transparent">
          <span className="text-4xl transition-transform group-hover:scale-110">📝</span><p className="text-sm font-semibold text-ink">Văn bản</p><p className="text-xs leading-snug text-ink-3">Chữ, ảnh, bảng</p></button>
        <button type="button" onClick={() => { setTypePicker(false); setNewSheetUrl(''); setNewSheet(true) }} className="group flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-line p-5 text-center transition hover:border-success hover:bg-success-transparent">
          <span className="text-4xl transition-transform group-hover:scale-110">🔗</span><p className="text-sm font-semibold text-ink">Google Sheet</p><p className="text-xs leading-snug text-ink-3">Nhúng Google Sheet</p></button>
      </div>
    </Modal>}
    {newSheet && <Modal onClose={() => setNewSheet(false)} z="z-[90]" className="max-w-lg">
      <ModalHeader title="Nhúng Google Sheet" onClose={() => setNewSheet(false)}/>
      <div className="space-y-4 p-5">
        <div><label className={LABEL} htmlFor="new-sheet-url">URL Google Sheet</label>
          <input id="new-sheet-url" type="url" autoFocus value={newSheetUrl} onChange={(e) => setNewSheetUrl(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void createSheet() }} placeholder="https://docs.google.com/spreadsheets/d/..." className={cx(INP, 'font-mono')}/></div>
        <SheetUrlHelp/>
        <div className="flex justify-end gap-2 pt-2"><Button onClick={() => setNewSheet(false)}>Huỷ</Button><Button variant="primary" onClick={() => void createSheet()}>Xác nhận & Tạo</Button></div>
      </div>
    </Modal>}
    {bulkShare && <BulkShareModal count={selected.size} people={people} teams={teams} onSubmit={(v) => void runBulk('share', v)} onClose={() => setBulkShare(false)}/>}
    {folderModal && <FolderModal folder={folderModal === 'new' ? null : folderModal} onSaved={() => void loadFolders()} onClose={() => setFolderModal(null)}/>}
    {folderShare && <FolderShareModal folder={folderShare} people={people} teams={teams} onChanged={(f) => { setFolderShare(f); void loadFolders() }} onClose={() => setFolderShare(null)}/>}
    {catModal && <CategoryModal category={catModal === 'new' ? null : catModal} people={people} teams={teams} onSaved={() => void load()} onDelete={(c) => void deleteCat(c)} onClose={() => setCatModal(null)}/>}
    {open && <DocEditorOverlay key={open.id} initial={open} folders={folders} categories={categories} people={people} teams={teams} onClose={closeDoc} onDeleted={closeDoc}/>}
    {confirmDialog}
  </div>
}
