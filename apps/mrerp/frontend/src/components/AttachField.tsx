import { useEffect, useRef, useState } from 'react'
import { calendarApi } from '../calendar/calendarApi'
import { fmtSize } from '../calendar/calendarUtils'
import { CalIcon } from '../calendar/icons'
import type { StagedAttachment } from '../calendar/types'
import { Button, control, toast } from '../ui/kit'
import { cx } from '../ui/tw'
import { AppIcon } from './AppIcon'

const MAX_FILES = 10
const MAX_FILE_BYTES = 25 * 1024 * 1024
const vn = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase()

/** Files, documents of Tài liệu and links waiting to be saved with a form; the same three buttons as the calendar's event form. */
export function AttachField({ staged, onStaged, files, onFiles }: { staged: StagedAttachment[]; onStaged: (next: StagedAttachment[]) => void; files: File[]; onFiles: (next: File[]) => void }) {
  const [open, setOpen] = useState<'docs' | 'link' | null>(null)
  const [docs, setDocs] = useState<{ uuid: string; title: string }[] | null>(null)
  const [query, setQuery] = useState('')
  const [url, setUrl] = useState('')
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { if (open === 'docs' && !docs) calendarApi.documents().then(setDocs).catch(() => setDocs([])) }, [open, docs])
  const found = (docs ?? []).filter((d) => vn(d.title || '').includes(vn(query.trim())))
  const toggle = (next: 'docs' | 'link') => setOpen(open === next ? null : next)
  const addLink = () => {
    const text = url.trim()
    if (!text) return
    const full = /^[a-z][a-z\d+.-]*:/i.test(text) ? text : `https://${text}`
    if (!/^https?:\/\/[^\s/]+\.[^\s]+$/i.test(full)) { toast('Link chưa đúng', 'danger'); return }
    onStaged([...staged, { kind: 'link', url: full, title: full.replace(/^https?:\/\//, '').slice(0, 60) }])
    setUrl(''); setOpen(null)
  }
  const pick = (list: FileList | null) => {
    const picked = Array.from(list ?? []), big = picked.filter((f) => f.size > MAX_FILE_BYTES)
    if (big.length) toast(`Tệp quá 25MB: ${big.map((f) => f.name).join(', ')}`, 'danger')
    const next = [...files, ...picked.filter((f) => f.size <= MAX_FILE_BYTES)]
    if (next.length > MAX_FILES) toast(`Tối đa ${MAX_FILES} tệp`, 'danger')
    onFiles(next.slice(0, MAX_FILES))
  }
  const row = (key: string, icon: 'file' | 'link' | 'clip', name: string, size: number | null, remove: () => void) => <li key={key} className="flex items-center gap-2 rounded-lg bg-surface-2 py-1 pr-1 pl-2.5 text-sm">
    <span className={icon === 'file' ? 'text-primary' : icon === 'link' ? 'text-info' : 'text-ink-3'}>{icon === 'clip' ? <AppIcon name="paperclip" size={14}/> : <CalIcon name={icon} size={14}/>}</span>
    <span className="min-w-0 flex-1 truncate text-ink">{name}</span>{size !== null && <span className="text-xs text-ink-3">{fmtSize(size)}</span>}
    <button type="button" aria-label={`Gỡ ${name}`} onClick={remove} className="grid size-8 shrink-0 cursor-pointer place-items-center rounded text-ink-3 hover:text-danger"><AppIcon name="close" size={13}/></button>
  </li>
  return <div className="grid gap-2">
    <div className="flex flex-wrap gap-2">
      <Button size="sm" icon="upload" onClick={() => input.current?.click()}>Tải tệp</Button>
      <Button size="sm" icon="documents" aria-expanded={open === 'docs'} onClick={() => toggle('docs')}>Tài liệu</Button>
      <Button size="sm" aria-expanded={open === 'link'} onClick={() => toggle('link')}><CalIcon name="link" size={15}/>Link</Button>
      <input ref={input} type="file" multiple className="hidden" aria-label="Chọn tệp" onChange={(e) => { pick(e.target.files); e.target.value = '' }}/>
    </div>
    {open === 'docs' && <div className="grid gap-1.5 rounded-lg border border-line p-2">
      <input autoFocus className={cx(control, 'h-9 text-[13px]')} placeholder="Tìm tài liệu" aria-label="Tìm tài liệu" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }}/>
      <div className="max-h-40 overflow-y-auto overscroll-contain">
        {docs === null ? <p className="px-2 py-1.5 text-xs text-ink-3">Đang tải…</p> : found.length === 0 ? <p className="px-2 py-1.5 text-xs text-ink-3">Không có tài liệu</p>
          : found.map((d) => <button key={d.uuid} type="button" onClick={() => { if (!staged.some((s) => s.kind === 'doc' && s.document_id === d.uuid)) onStaged([...staged, { kind: 'doc', document_id: d.uuid, title: d.title }]); setOpen(null); setQuery('') }}
            className="flex min-h-9 w-full cursor-pointer items-center gap-2 rounded-lg px-2 text-left text-[13px] text-ink hover:bg-surface-2"><span className="text-primary"><CalIcon name="file" size={14}/></span><span className="truncate">{d.title || '(Không tiêu đề)'}</span></button>)}
      </div>
    </div>}
    {open === 'link' && <div className="flex gap-2">
      <input autoFocus className={cx(control, 'h-9 text-[13px]')} placeholder="https://" aria-label="Link đính kèm" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addLink() } }}/>
      <Button size="sm" variant="primary" onClick={addLink}>Thêm</Button>
    </div>}
    {staged.length + files.length > 0 && <ul className="grid gap-1">
      {staged.map((a, i) => row(`s${i}`, a.kind === 'doc' ? 'file' : 'link', a.title, null, () => onStaged(staged.filter((_, x) => x !== i))))}
      {files.map((f, i) => row(`f${i}`, 'clip', f.name, f.size, () => onFiles(files.filter((_, x) => x !== i))))}
    </ul>}
  </div>
}
