import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import './document-folders.css'
import { AppIcon } from '../components/AppIcon'
import type { DocumentFolder, InternalDocument, Phase3AudienceOptions, Session } from '../types'

function formatDate(value: string) { return new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(value)) }

export function DocumentsWorkspace({ session }: { session: Session }) {
  const capabilities = useMemo(() => new Set(session.capabilities ?? []), [session.capabilities])
  const canUpload = capabilities.has('documents_domain.upload_documents')
  const canManageAll = capabilities.has('documents_domain.manage_all_documents')
  const [folders,setFolders] = useState<DocumentFolder[]>([])
  const [folderUuid,setFolderUuid] = useState<string|null>(null)
  const [folderEditor,setFolderEditor] = useState<DocumentFolder|'new'|null>(null)
  const [folderName,setFolderName] = useState('')
  const folder = folders.find(item=>item.uuid===folderUuid)
  const loadSequence = useRef(0)
  const [documents, setDocuments] = useState<InternalDocument[]>([])
  const [audience, setAudience] = useState<Phase3AudienceOptions>({ employees: [], teams: [] })
  const [selected, setSelected] = useState<InternalDocument | null>(null)
  const [showComposer, setShowComposer] = useState(false)
  const [includeArchived, setIncludeArchived] = useState(false)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [form, setForm] = useState<{ title: string; description: string; category: string; scope: InternalDocument['scope']; team_uuids: string[]; employee_uuids: string[]; external_url: string }>({ title: '', description: '', category: '', scope: 'teams', team_uuids: [], employee_uuids: [], external_url: '' })
  const inspectorRef = useRef<HTMLElement | null>(null)
  const returnFocusRef = useRef<HTMLElement | null>(null)
  const selectedUuid = selected?.uuid

  const load = useCallback(async () => {
    const sequence=++loadSequence.current
    setLoading(true); setError('')
    try {
      const [folderRows,page,options] = await Promise.all([api.documentFolders(includeArchived), folderUuid ? api.documents(includeArchived,folderUuid) : Promise.resolve({results:[]}), canUpload ? api.documentAudience() : Promise.resolve({employees:[],teams:[]})])
      if(sequence!==loadSequence.current)return
      setFolders(folderRows)
      setDocuments(page.results)
      setAudience(options)
      setSelected((current) => current ? page.results.find((item) => item.uuid === current.uuid) ?? null : null)
      setForm((current) => ({ ...current, team_uuids: current.team_uuids.length ? current.team_uuids : options.teams[0] ? [options.teams[0].uuid] : [] }))
    } catch (reason) { if(sequence===loadSequence.current)setError(reason instanceof Error ? reason.message : 'Không tải được thư viện tài liệu.') }
    finally { if(sequence===loadSequence.current)setLoading(false) }
  }, [canUpload, includeArchived, folderUuid])

  useEffect(() => {
    const timeout = window.setTimeout(() => void load(), 0)
    return () => { window.clearTimeout(timeout); loadSequence.current+=1 }
  }, [load])

  useEffect(() => {
    if (selectedUuid) inspectorRef.current?.focus()
  }, [selectedUuid])

  async function create(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError('')
    try {
      const created = await api.createDocument({...form,folder_uuid:folderUuid??undefined})
      setForm({ title: '', description: '', category: '', scope: 'teams', team_uuids: audience.teams[0] ? [audience.teams[0].uuid] : [], employee_uuids: [], external_url: '' })
      setShowComposer(false)
      await load()
      setFolderUuid(created.folder)
      setSelected(created)
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Không tạo được tài liệu.') }
    finally { setBusy(false) }
  }

  async function toggleArchive(document: InternalDocument) {
    setBusy(true); setError('')
    try { if (document.is_archived) await api.restoreDocument(document.uuid); else await api.archiveDocument(document.uuid); await load() }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Không thay đổi được trạng thái tài liệu.') }
    finally { setBusy(false) }
  }

  function openDocument(document: InternalDocument) {
    if (document.external_url && !document.is_archived) {
      window.open(document.external_url, '_blank', 'noopener,noreferrer')
      return
    }
    returnFocusRef.current = window.document.activeElement instanceof HTMLElement ? window.document.activeElement : null
    setSelected(document)
  }

  function closeDocument() {
    setSelected(null)
    returnFocusRef.current?.focus()
  }

  return <section className="documents-workspace phase3-workspace" aria-busy={loading || busy}>
    <header className="documents-folder-heading">
      <div>{folderUuid&&<button className="document-back" disabled={busy} onClick={()=>{setFolderUuid(null);setSelected(null);setShowComposer(false)}}>Tài liệu /</button>}<h2>{folderUuid?folder?.name??'Tài liệu':'Tài liệu'}</h2></div>
      <div className="documents-actions">{!folderUuid&&canManageAll&&<button className="primary-button" disabled={busy} onClick={()=>{setFolderEditor('new');setFolderName('')}}><AppIcon name="plus"/>Tạo thư mục</button>}{canUpload&&(folderUuid||(!loading&&!folders.length))&&<button className="primary-button" disabled={busy} onClick={()=>setShowComposer(!showComposer)}><AppIcon name="plus"/>{showComposer?'Đóng biểu mẫu':'Tạo tài liệu'}</button>}<label className="archive-toggle"><input type="checkbox" checked={includeArchived} onChange={event=>setIncludeArchived(event.target.checked)}/>Hiện lưu trữ</label></div>
    </header>
    {error&&<div className="alert alert--error" role="alert">{error}<button className="secondary-button" disabled={busy||loading} onClick={()=>void load()}>Thử lại</button></div>}
    {folderEditor&&<form className="document-folder-editor" onSubmit={async event=>{event.preventDefault();setBusy(true);setError('');try{if(folderEditor==='new')await api.createDocumentFolder(folderName);else await api.renameDocumentFolder(folderEditor.uuid,folderName,folderEditor.version);setFolderEditor(null);await load()}catch(reason){setError(reason instanceof Error?reason.message:'Không lưu được thư mục.')}finally{setBusy(false)}}}>
      <label>{folderEditor==='new'?'Thư mục mới':'Đổi tên thư mục'}<input autoFocus aria-label="Tên thư mục" required maxLength={120} value={folderName} disabled={busy} onChange={event=>setFolderName(event.target.value)}/></label><button className="primary-button" disabled={busy||!folderName.trim()}>Lưu</button><button type="button" className="secondary-button" disabled={busy} onClick={()=>setFolderEditor(null)}>Hủy</button>
    </form>}
    {showComposer && <form className="document-composer" onSubmit={create}>
      <header><div><h3>Tài liệu mới</h3></div><AppIcon name="documents" size={24} /></header>
      <div className="document-composer__grid">
        <label>Tiêu đề<input required maxLength={180} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} /></label>
        <label>Phân loại<input maxLength={80} placeholder="Ví dụ: Hướng dẫn, Chính sách" value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })} /></label>
        <label>Phạm vi<select value={form.scope} onChange={(event) => setForm({ ...form, scope: event.target.value as InternalDocument['scope'], team_uuids: [], employee_uuids: [] })}><option value="teams">Team</option><option value="employees">Nhân sự cụ thể</option>{canManageAll && <option value="company">Toàn công ty</option>}{canManageAll && <option value="hr_confidential">HR confidential</option>}</select></label>
        {form.scope === 'teams' && <label>Team<select multiple required value={form.team_uuids} onChange={(event) => setForm({ ...form, team_uuids: Array.from(event.target.selectedOptions, (option) => option.value) })}>{audience.teams.map((team) => <option key={team.uuid} value={team.uuid}>{team.name}</option>)}</select></label>}
        {form.scope === 'employees' && <label>Người nhận<select multiple required value={form.employee_uuids} onChange={(event) => setForm({ ...form, employee_uuids: Array.from(event.target.selectedOptions, (option) => option.value) })}>{audience.employees.map((employee) => <option key={employee.uuid} value={employee.uuid}>{employee.display_name || employee.employee_code} · {employee.team_name ?? 'Chưa có Team'}</option>)}</select></label>}
        <label className="span-two">Mô tả<textarea maxLength={5000} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></label>
        <label className="span-two">Liên kết<input type="url" required maxLength={2048} placeholder="https://…" value={form.external_url} onChange={event => setForm({ ...form, external_url: event.target.value })} /></label>
      </div>
      <button className="primary-button" disabled={busy || !form.external_url.trim()}>Phát hành</button>
    </form>}
    {loading ? <div className="phase3-loading" role="status"><span className="visually-hidden">Đang tải Tài liệu…</span><span /><span /><span /></div> : !folderUuid ? <div className="document-folder-list">{folders.map(item=><div className="document-folder-row" key={item.uuid}><button className="document-folder-open" disabled={busy} onClick={()=>{setFolderUuid(item.uuid);setFolderEditor(null);setSelected(null)}}><AppIcon name="folder" size={28}/><span><strong>{item.name}</strong><small>{item.document_count} tài liệu</small></span></button>{canManageAll&&<button className="document-folder-rename" aria-label={`Đổi tên ${item.name}`} disabled={busy} onClick={()=>{setFolderEditor(item);setFolderName(item.name)}}><AppIcon name="edit"/></button>}</div>)}{!folders.length&&!error&&<p className="document-folder-empty">Chưa có thư mục.</p>}</div> : <div className={`document-library ${selected ? 'has-detail' : ''}`}>
      <section className="document-ledger">
        <header className="document-ledger__head"><span>Tài liệu</span><span>Phạm vi</span><span>Liên kết</span><span>Cập nhật</span></header>
        {documents.length === 0 ? <div className="empty-state"><strong>Chưa có tài liệu.</strong></div> : documents.map((document) => { const direct = !!document.external_url && !document.is_archived; const Row = direct ? 'a' : 'button'; return <Row href={direct ? document.external_url : undefined} target={direct ? '_blank' : undefined} rel={direct ? 'noopener noreferrer' : undefined} key={document.uuid} className={`document-row ${selected?.uuid === document.uuid ? 'selected' : ''} ${document.is_archived ? 'archived' : ''}`} aria-expanded={selected?.uuid === document.uuid} aria-controls="document-inspector" onClick={direct ? undefined : () => openDocument(document)}>
          <span><i className="document-file-mark"><AppIcon name="documents" /></i><span><strong>{document.title}</strong><small>{document.category || 'Chưa phân loại'} · {document.owner_name}</small></span></span>
          <span>{document.scope_label}</span><span>Mở liên kết ↗</span><time>{formatDate(document.updated_at)}</time>
        </Row> })}
      </section>
      {selected && <aside className="document-detail" id="document-inspector" ref={inspectorRef} role="dialog" aria-modal="false" aria-label={`Chi tiết tài liệu ${selected.title}`} tabIndex={-1} onKeyDown={(event) => { if (event.key === 'Escape') closeDocument() }}>
        <button className="inspector-close" aria-label="Đóng chi tiết tài liệu" onClick={closeDocument}><AppIcon name="close" /></button>
        <header><span className="document-detail__mark"><AppIcon name="documents" size={28} /></span><div><h3>{selected.title}</h3><p>{selected.scope_label} · {selected.owner_name}</p></div></header>
        {selected.description && <p className="document-description">{selected.description}</p>}
        <div className="document-audience"><strong>Ai đang được xem?</strong><p>{selected.scope === 'company' ? 'Toàn công ty' : selected.scope === 'hr_confidential' ? 'HR confidential' : [...selected.audience_team_names, ...selected.audience_employee_names].join(' · ')}</p></div>
        {selected.external_url && <a href={selected.external_url} target="_blank" rel="noopener noreferrer">Mở liên kết <AppIcon name="external" /></a>}
        {selected.can_manage && <button className={selected.is_archived ? 'primary-button document-archive-action' : 'secondary-button document-archive-action'} disabled={busy} onClick={() => void toggleArchive(selected)}>{selected.is_archived ? 'Khôi phục tài liệu' : 'Lưu trữ 30 ngày'}</button>}
      </aside>}
    </div>}
  </section>
}
