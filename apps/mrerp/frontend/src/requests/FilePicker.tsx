import { useId, useState } from 'react'
import { AppIcon } from '../components/AppIcon'
import { cx } from '../ui/tw'

const MAX_FILES = 5
const MAX_SIZE = 20 * 1024 * 1024

/** File input with drag and drop. Any file type (user 01/12/2026); the server checks size and count and keeps
 *  files it cannot verify as download-only. `.rq-drop` stays: the e2e suites put files on its input. */
export function FilePicker({ files, onChange, compact = false, label = 'Chọn tệp' }: { files: File[]; onChange: (files: File[]) => void; compact?: boolean; label?: string }) {
  const id = useId()
  const [over, setOver] = useState(false)
  const [warning, setWarning] = useState('')
  function add(list: FileList | null) {
    if (!list) return
    const incoming = Array.from(list)
    const big = incoming.find(f => f.size > MAX_SIZE)
    const next = [...files, ...incoming.filter(f => f.size <= MAX_SIZE)].slice(0, MAX_FILES)
    setWarning(big ? `${big.name} lớn hơn 20 MB.` : files.length + incoming.length > MAX_FILES ? `Tối đa ${MAX_FILES} tệp.` : '')
    onChange(next)
  }
  return <div className="grid min-w-0 gap-2">
    <label htmlFor={id} className={cx('rq-drop relative flex cursor-pointer items-center gap-3 rounded-card border border-dashed px-4 text-[13px] text-ink-3 transition-colors duration-150 focus-within:shadow-ring [.err_&]:border-danger',
      compact ? 'min-h-12 py-2' : 'min-h-16 py-3', over ? 'border-primary bg-primary-transparent' : 'border-line-2 bg-surface-2 hover:border-ink-3 hover:bg-surface')}
      onDragOver={event => { event.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
      onDrop={event => { event.preventDefault(); setOver(false); add(event.dataTransfer.files) }}>
      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-surface text-ink-2 shadow-xs ring-1 ring-line"><AppIcon name="upload" size={16}/></span>
      <span className="min-w-0"><strong className="font-semibold text-primary">{label}</strong> hoặc kéo vào đây · tối đa 5 tệp, mỗi tệp 20 MB</span>
      <input id={id} type="file" multiple className="pointer-events-none absolute size-px opacity-0" onChange={event => { add(event.target.files); event.target.value = '' }} />
    </label>
    {warning && <small className="text-xs text-danger">{warning}</small>}
    {files.length > 0 && <ul className="flex flex-wrap gap-1.5">{files.map((f, i) => <li key={`${f.name}-${i}`} className="inline-flex h-7 max-w-full items-center gap-1.5 rounded-full bg-surface-2 pr-1 pl-2.5 text-xs text-ink-2 ring-1 ring-line ring-inset">
      <AppIcon name="paperclip" size={13}/><span className="truncate">{f.name}</span>
      <button type="button" aria-label={`Bỏ ${f.name}`} className="grid size-5 cursor-pointer place-items-center rounded-full! text-ink-3 hover:bg-surface hover:text-ink" onClick={() => onChange(files.filter((_, j) => j !== i))}><AppIcon name="close" size={12}/></button></li>)}</ul>}
  </div>
}
