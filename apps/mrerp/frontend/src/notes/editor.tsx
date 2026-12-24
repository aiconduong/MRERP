// Rich-text editor of Ghi chú (ADR-0146): copy of work.mrecom.vn Notes.jsx NoteToolbar + utils/listIndent.js (Tiptap).
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Extension, type AnyExtension, type Editor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { Underline } from '@tiptap/extension-underline'
import { Link } from '@tiptap/extension-link'
import { Image } from '@tiptap/extension-image'
import { TextAlign } from '@tiptap/extension-text-align'
import { Highlight } from '@tiptap/extension-highlight'
import { Color } from '@tiptap/extension-color'
import { TextStyle } from '@tiptap/extension-text-style'
import { Placeholder } from '@tiptap/extension-placeholder'
import { TaskList } from '@tiptap/extension-task-list'
import { TaskItem } from '@tiptap/extension-task-item'
import { Table, TableRow, TableHeader, TableCell } from '@tiptap/extension-table'
import { Select } from '../ui/kit'
import { cx } from '../ui/tw'

// ─── Nested lists: Tab / Shift+Tab, marker style per level (utils/listIndent.js) ─────────────────────────────────────
const itemName = (editor: Editor) => editor.isActive('taskItem') ? 'taskItem' : editor.isActive('listItem') ? 'listItem' : null
const ListIndent = Extension.create({
  name: 'listIndent',
  priority: 200,
  addKeyboardShortcuts() {
    const sink = ({ editor }: { editor: Editor }) => { const n = itemName(editor); if (!n) return false; editor.commands.sinkListItem(n); return true }
    const lift = ({ editor }: { editor: Editor }) => { const n = itemName(editor); if (!n) return false; editor.commands.liftListItem(n); return true }
    return { Tab: sink, 'Shift-Tab': lift, 'Mod-]': sink, 'Mod-[': lift }
  },
})
const indentList = (editor: Editor) => { const n = itemName(editor); if (n) editor.chain().focus().sinkListItem(n).run() }
const outdentList = (editor: Editor) => { const n = itemName(editor); if (n) editor.chain().focus().liftListItem(n).run() }
const canIndent = (editor: Editor) => { const n = itemName(editor); return !!n && editor.can().sinkListItem(n) }
const canOutdent = (editor: Editor) => { const n = itemName(editor); return !!n && editor.can().liftListItem(n) }

function nestedListCss(scope: string) {
  const L = ':is(ul,ol)'
  const ul = (d: number) => `${scope} ${Array(d).fill(L).join(' ')}${d ? ' ' : ''}ul:not([data-type="taskList"])`
  const ol = (d: number) => `${scope} ${Array(d).fill(L).join(' ')}${d ? ' ' : ''}ol`
  return `
${ul(0)} { list-style: disc; padding-left: 1.6em; }
${ul(1)} { list-style: circle; }
${ul(2)} { list-style: square; }
${ul(3)} { list-style: disc; }
${ul(4)} { list-style: circle; }
${ol(0)} { list-style: decimal; padding-left: 1.7em; }
${ol(1)} { list-style: lower-alpha; }
${ol(2)} { list-style: lower-roman; }
${ol(3)} { list-style: decimal; }
${ol(4)} { list-style: lower-alpha; }
${scope} li::marker { color: #64748b; }
${scope} li > ${L}:not([data-type="taskList"]) { margin: .1em 0 .1em .15em; padding-left: 1.45em; border-left: 1px solid #d9dee5; }
${scope} li > ul[data-type="taskList"] { margin: .1em 0 .1em 1.1em; padding-left: .3em; border-left: 1px solid #d9dee5; }
${scope} li > p { margin: 0; }
`
}

export const EDITOR_STYLES = `
  .note-prosemirror { outline: none; min-height: 200px; font-size: 0.95rem; line-height: 1.75; color: #1f2937; }
  .note-prosemirror .ProseMirror { outline: none !important; box-shadow: none !important; border: none !important; min-height: 200px; }
  .note-prosemirror p { margin: 0.4em 0; }
  .note-prosemirror h1 { font-size: 1.8em; font-weight: 700; margin: 0.6em 0 0.3em; line-height: 1.2; color: #111827; }
  .note-prosemirror h2 { font-size: 1.4em; font-weight: 700; margin: 0.5em 0 0.25em; line-height: 1.3; color: #1f2937; }
  .note-prosemirror h3 { font-size: 1.15em; font-weight: 600; margin: 0.4em 0 0.2em; line-height: 1.4; color: #374151; }
  .note-prosemirror ul, .note-prosemirror ol { margin: 0.4em 0; }
  .note-prosemirror li { margin: 0.15em 0; }
  ${nestedListCss('.note-prosemirror')}
  .note-prosemirror ul[data-type="taskList"] { list-style: none; padding-left: 0.4em; }
  .note-prosemirror ul[data-type="taskList"] li { display: flex; align-items: flex-start; gap: 0.5em; }
  .note-prosemirror ul[data-type="taskList"] li input[type="checkbox"] { margin-top: 0.25em; width: 1em; height: 1em; cursor: pointer; accent-color: #3b82f6; flex-shrink: 0; }
  .note-prosemirror blockquote { border-left: 4px solid #c7d2fe; padding: 0.5em 1em; margin: 0.6em 0; color: #4b5563; background: #eef2ff; border-radius: 0 8px 8px 0; }
  .note-prosemirror code { background: #f3f4f6; padding: 0.1em 0.4em; border-radius: 4px; font-size: 0.85em; font-family: ui-monospace, monospace; color: #7c3aed; }
  .note-prosemirror pre { background: #1e293b; color: #e2e8f0; padding: 1em 1.25em; border-radius: 10px; margin: 0.6em 0; overflow-x: auto; }
  .note-prosemirror pre code { background: none; color: inherit; padding: 0; }
  .note-prosemirror a { color: #3b82f6; text-decoration: underline; cursor: pointer; }
  .note-prosemirror table { border-collapse: collapse; width: 100%; margin: 0.6em 0; }
  .note-prosemirror th { background: #f8fafc; font-weight: 600; padding: 0.5em 0.75em; border: 1px solid #e5e7eb; text-align: left; font-size: 0.85em; }
  .note-prosemirror td { padding: 0.4em 0.75em; border: 1px solid #e5e7eb; vertical-align: top; }
  .note-prosemirror tr:nth-child(even) td { background: #f9fafb; }
  .note-prosemirror hr { border: none; border-top: 2px solid #e5e7eb; margin: 0.8em 0; }
  .note-prosemirror p.is-editor-empty:first-child::before { content: attr(data-placeholder); color: #9ca3af; pointer-events: none; float: left; height: 0; }
  .note-prosemirror mark { border-radius: 3px; padding: 0 2px; }
  .note-prosemirror img { max-width: 100%; border-radius: 8px; margin: 0.4em 0; }
`

export function buildExtensions(placeholder = 'Viết nội dung ghi chú...', extra: AnyExtension[] = []) {
  return [
    StarterKit.configure({ codeBlock: false, link: false, underline: false }),
    Underline,
    Link.configure({ openOnClick: false }),
    Image.configure({ allowBase64: true }),
    TextAlign.configure({ types: ['heading', 'paragraph'] }),
    Highlight.configure({ multicolor: true }),
    TextStyle,
    Color,
    Placeholder.configure({ placeholder }),
    TaskList,
    TaskItem.configure({ nested: true }),
    Table.configure({ resizable: false }),
    TableRow,
    TableHeader,
    TableCell,
    ListIndent,
    ...extra,
  ]
}

const TEXT_COLORS = ['#000000', '#374151', '#6b7280', '#ef4444', '#f97316', '#eab308', '#22c55e', '#3b82f6', '#8b5cf6', '#ec4899']
const HIGHLIGHT_COLORS = ['#fef08a', '#bbf7d0', '#bfdbfe', '#fecaca', '#e9d5ff', '#fed7aa', '#f0f0f0']

function Btn({ active, onClick, title, children, disabled }: { active?: boolean; onClick?: () => void; title: string; children: ReactNode; disabled?: boolean }) {
  return <button type="button" onMouseDown={(e) => { e.preventDefault(); onClick?.() }} disabled={disabled} title={title} aria-label={title}
    className={cx('shrink-0 cursor-pointer rounded-md p-1.5 text-sm transition-colors disabled:cursor-default disabled:opacity-30',
      active ? 'bg-primary-transparent text-primary' : 'text-ink-2 hover:bg-surface-2')}>
    {children}
  </button>
}
const Div = () => <div className="mx-0.5 h-5 w-px shrink-0 bg-line"/>

function ColorPick({ colors, current, onPick, title, icon }: { colors: string[]; current?: string; onPick: (c: string) => void; title: string; icon: string }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [open])
  return <div ref={ref} className="relative shrink-0">
    <button type="button" onMouseDown={(e) => { e.preventDefault(); setOpen((o) => !o) }} title={title} aria-label={title}
      className="flex cursor-pointer items-center gap-0.5 rounded-md p-1.5 text-sm text-ink-2 hover:bg-surface-2">
      <span className="text-xs font-bold">{icon}</span>
      <span className="h-1.5 w-3.5 rounded-sm border border-line" style={{ backgroundColor: current || '#000' }}/>
    </button>
    {open && <div className="absolute top-full left-0 z-50 mt-1 flex w-[132px] flex-wrap gap-1.5 rounded-xl border border-line bg-surface p-2 shadow-pop">
      {colors.map((c) => <button type="button" key={c} aria-label={c} onMouseDown={(e) => { e.preventDefault(); onPick(c); setOpen(false) }}
        className="size-7 cursor-pointer rounded-md border-2 transition-transform hover:scale-110"
        style={{ backgroundColor: c, borderColor: current === c ? '#3b82f6' : 'transparent' }}/>)}
    </div>}
  </div>
}

const I = (d: string, fill = false) => <svg className="size-4" viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'} stroke={fill ? 'none' : 'currentColor'} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d}/></svg>

/** Toolbar of work.mrecom Notes.jsx; the link URL is asked in the app (onAskLink) instead of window.prompt. */
export function NoteToolbar({ editor, onAskLink, extra }: { editor: Editor | null; onAskLink: (current: string) => Promise<string | null>; extra?: ReactNode }) {
  const imgRef = useRef<HTMLInputElement>(null)
  if (!editor) return null
  const setLink = async () => {
    const url = await onAskLink(editor.getAttributes('link').href || '')
    if (url === null) return
    if (!url) { editor.chain().focus().unsetLink().run(); return }
    editor.chain().focus().setLink({ href: url, target: '_blank' }).run()
  }
  const handleImage = (file?: File) => {
    if (!file) return
    const reader = new FileReader()
    reader.onload = (e) => { if (typeof e.target?.result === 'string') editor.chain().focus().setImage({ src: e.target.result }).run() }
    reader.readAsDataURL(file)
  }
  const heading = editor.isActive('heading', { level: 1 }) ? '1' : editor.isActive('heading', { level: 2 }) ? '2' : editor.isActive('heading', { level: 3 }) ? '3' : '0'
  return <div className="sticky top-0 z-10 flex shrink-0 flex-wrap items-center gap-0.5 border-b border-line bg-surface/80 px-3 py-1.5">
    <Btn onClick={() => editor.chain().focus().undo().run()} title="Hoàn tác" disabled={!editor.can().undo()}>{I('M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6')}</Btn>
    <Btn onClick={() => editor.chain().focus().redo().run()} title="Làm lại" disabled={!editor.can().redo()}>{I('M21 10H11a8 8 0 00-8 8v2m18-10l-6 6m6-6l-6-6')}</Btn>
    <Div/>
    <Select aria-label="Kiểu chữ" value={heading} onChange={(e) => {
      const v = e.target.value
      if (v === '0') editor.chain().focus().setParagraph().run()
      else editor.chain().focus().setHeading({ level: Number(v) as 1 | 2 | 3 }).run()
    }} wrapperClassName="shrink-0" className="h-7 rounded-md! border-line! px-2 py-1 text-xs! text-ink-2" onCloseAutoFocus={(e) => { e.preventDefault(); editor.commands.focus() }}>
      <option value="0">Văn bản</option>
      <option value="1">Tiêu đề 1</option>
      <option value="2">Tiêu đề 2</option>
      <option value="3">Tiêu đề 3</option>
    </Select>
    <Div/>
    <Btn active={editor.isActive('bold')} onClick={() => editor.chain().focus().toggleBold().run()} title="Đậm">{I('M15.6 10.79c.97-.67 1.65-1.77 1.65-2.79 0-2.26-1.75-4-4-4H7v14h7.04c2.09 0 3.71-1.7 3.71-3.79 0-1.52-.86-2.82-2.15-3.42zM10 6.5h3c.83 0 1.5.67 1.5 1.5s-.67 1.5-1.5 1.5h-3v-3zm3.5 9H10v-3h3.5c.83 0 1.5.67 1.5 1.5s-.67 1.5-1.5 1.5z', true)}</Btn>
    <Btn active={editor.isActive('italic')} onClick={() => editor.chain().focus().toggleItalic().run()} title="Nghiêng">{I('M10 4v3h2.21l-3.42 8H6v3h8v-3h-2.21l3.42-8H18V4z', true)}</Btn>
    <Btn active={editor.isActive('underline')} onClick={() => editor.chain().focus().toggleUnderline().run()} title="Gạch chân">{I('M12 17c3.31 0 6-2.69 6-6V3h-2.5v8c0 1.93-1.57 3.5-3.5 3.5S8.5 12.93 8.5 11V3H6v8c0 3.31 2.69 6 6 6zm-7 2v2h14v-2H5z', true)}</Btn>
    <Btn active={editor.isActive('strike')} onClick={() => editor.chain().focus().toggleStrike().run()} title="Gạch ngang">{I('M6.85 7.08C6.85 4.37 9.45 3 12.24 3c1.64 0 3 .49 3.9 1.28.77.65 1.46 1.73 1.46 3.24h-3.01c0-.31-.05-.59-.15-.85-.29-.86-1.2-1.28-2.25-1.28-1.86 0-2.34.9-2.34 1.69 0 .48.25.88.74 1.21L6.85 7.08zM21 12H3v2h9.62c1.15.45 1.96.99 1.96 2.08 0 1.09-.91 2.04-2.97 2.04-1.44 0-2.84-.64-2.84-2.04H6.76c0 .99.28 1.93 1.02 2.65C8.87 20.6 10.64 21 12.24 21c2.56 0 5.16-.96 5.73-3.44H21v-2h-3.18c.14-.46.18-.96.18-1.56H21v-2z', true)}</Btn>
    <Div/>
    <ColorPick colors={TEXT_COLORS} current={editor.getAttributes('textStyle').color} onPick={(c) => editor.chain().focus().setColor(c).run()} title="Màu chữ" icon="A"/>
    <ColorPick colors={HIGHLIGHT_COLORS} current={editor.getAttributes('highlight').color} onPick={(c) => editor.chain().focus().setHighlight({ color: c }).run()} title="Tô sáng" icon="▮"/>
    <Div/>
    <Btn active={editor.isActive('bulletList')} onClick={() => editor.chain().focus().toggleBulletList().run()} title="Danh sách dấu chấm">{I('M4 10.5c-.83 0-1.5.67-1.5 1.5s.67 1.5 1.5 1.5 1.5-.67 1.5-1.5-.67-1.5-1.5-1.5zm0-6c-.83 0-1.5.67-1.5 1.5S3.17 7.5 4 7.5 5.5 6.83 5.5 6 4.83 4.5 4 4.5zm0 12c-.83 0-1.5.68-1.5 1.5s.68 1.5 1.5 1.5 1.5-.68 1.5-1.5-.67-1.5-1.5-1.5zM7 19h14v-2H7v2zm0-6h14v-2H7v2zm0-8v2h14V5H7z', true)}</Btn>
    <Btn active={editor.isActive('orderedList')} onClick={() => editor.chain().focus().toggleOrderedList().run()} title="Danh sách số">{I('M2 17h2v.5H3v1h1v.5H2v1h3v-4H2v1zm1-9h1V4H2v1h1v3zm-1 3h1.8L2 13.1v.9h3v-1H3.2L5 10.9V10H2v1zm5-6v2h14V5H7zm0 14h14v-2H7v2zm0-6h14v-2H7v2z', true)}</Btn>
    <Btn active={editor.isActive('taskList')} onClick={() => editor.chain().focus().toggleTaskList().run()} title="Checklist">{I('M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4')}</Btn>
    <Btn onClick={() => outdentList(editor)} title="Lùi ra một cấp (Shift+Tab)" disabled={!canOutdent(editor)}>{I('M3 5h18M11 9h10M11 13h10M3 17h18M7 8l-4 3 4 3z')}</Btn>
    <Btn onClick={() => indentList(editor)} title="Thụt vào một cấp (Tab): thành mục con" disabled={!canIndent(editor)}>{I('M3 5h18M11 9h10M11 13h10M3 17h18M3 8l4 3-4 3z')}</Btn>
    <Div/>
    <Btn active={editor.isActive({ textAlign: 'left' })} onClick={() => editor.chain().focus().setTextAlign('left').run()} title="Căn trái">{I('M15 15H3v2h12v-2zm0-8H3v2h12V7zM3 13h18v-2H3v2zm0 8h18v-2H3v2zM3 3v2h18V3H3z', true)}</Btn>
    <Btn active={editor.isActive({ textAlign: 'center' })} onClick={() => editor.chain().focus().setTextAlign('center').run()} title="Căn giữa">{I('M7 15v2h10v-2H7zm-4 6h18v-2H3v2zm0-8h18v-2H3v2zm4-6v2h10V7H7zM3 3v2h18V3H3z', true)}</Btn>
    <Btn active={editor.isActive({ textAlign: 'right' })} onClick={() => editor.chain().focus().setTextAlign('right').run()} title="Căn phải">{I('M3 21h18v-2H3v2zm6-4h12v-2H9v2zm-6-4h18v-2H3v2zm6-4h12V7H9v2zM3 3v2h18V3H3z', true)}</Btn>
    <Div/>
    <Btn active={editor.isActive('blockquote')} onClick={() => editor.chain().focus().toggleBlockquote().run()} title="Trích dẫn">{I('M6 17h3l2-4V7H5v6h3zm8 0h3l2-4V7h-6v6h3z', true)}</Btn>
    <Btn active={editor.isActive('code')} onClick={() => editor.chain().focus().toggleCode().run()} title="Khối code">{I('M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4')}</Btn>
    <Btn onClick={() => editor.chain().focus().setHorizontalRule().run()} title="Đường kẻ ngang">{I('M5 12h14')}</Btn>
    <Div/>
    <Btn active={editor.isActive('link')} onClick={() => void setLink()} title="Chèn liên kết">{I('M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1')}</Btn>
    <Btn onClick={() => imgRef.current?.click()} title="Chèn ảnh">{I('M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z')}</Btn>
    <input ref={imgRef} type="file" accept="image/*" className="hidden" onChange={(e) => { handleImage(e.target.files?.[0]); e.target.value = '' }}/>
    {extra}
    <Div/>
    <Btn onClick={() => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()} title="Chèn bảng">{I('M3 10h18M3 14h18M10 3v18M3 3h18v18H3V3z')}</Btn>
    {editor.isActive('table') && <>
      <Div/>
      <Btn onClick={() => editor.chain().focus().addColumnAfter().run()} title="Thêm cột"><span className="text-[10px] font-bold">+Col</span></Btn>
      <Btn onClick={() => editor.chain().focus().addRowAfter().run()} title="Thêm hàng"><span className="text-[10px] font-bold">+Row</span></Btn>
      <Btn onClick={() => editor.chain().focus().deleteColumn().run()} title="Xóa cột"><span className="text-[10px] font-bold">-Col</span></Btn>
      <Btn onClick={() => editor.chain().focus().deleteRow().run()} title="Xóa hàng"><span className="text-[10px] font-bold">-Row</span></Btn>
      <Btn onClick={() => editor.chain().focus().deleteTable().run()} title="Xóa bảng"><span className="text-[10px] font-bold">✕Tbl</span></Btn>
    </>}
  </div>
}
