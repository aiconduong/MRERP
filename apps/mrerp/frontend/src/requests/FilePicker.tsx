import { useId, useState } from 'react'
import { AppIcon } from '../components/AppIcon'

const ACCEPT = '.jpg,.jpeg,.png,.webp,.pdf,.docx,.xlsx,.csv,.txt,.zip'
const MAX_FILES = 5
const MAX_SIZE = 20 * 1024 * 1024

/** File input with drag and drop. The server validates again (type, content, size). */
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
  return <div className="rq-files-pick">
    <label htmlFor={id} className={`rq-drop ${compact ? 'compact' : ''} ${over ? 'over' : ''}`}
      onDragOver={event => { event.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
      onDrop={event => { event.preventDefault(); setOver(false); add(event.dataTransfer.files) }}>
      <AppIcon name="upload" size={18}/><span><strong>{label}</strong> hoặc kéo vào đây · tối đa 5 tệp, mỗi tệp 20 MB</span>
      <input id={id} type="file" multiple accept={ACCEPT} onChange={event => { add(event.target.files); event.target.value = '' }} />
    </label>
    {warning && <small className="rq-msg">{warning}</small>}
    {files.length > 0 && <ul className="rq-attached">{files.map((f, i) => <li key={`${f.name}-${i}`}><AppIcon name="paperclip" size={14}/><span>{f.name}</span>
      <button type="button" aria-label={`Bỏ ${f.name}`} onClick={() => onChange(files.filter((_, j) => j !== i))}><AppIcon name="close" size={14}/></button></li>)}</ul>}
  </div>
}
