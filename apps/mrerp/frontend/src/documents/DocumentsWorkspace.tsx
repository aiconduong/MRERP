import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import './documents-tw.css'
import { AppIcon } from '../components/AppIcon'
import type { DocumentFolder, InternalDocument, Phase3AudienceOptions, Session } from '../types'
import { Badge, Button, EmptyState, Notice, Skeleton, StatCard, control, surface } from '../ui/kit'
import { cx } from '../ui/tw'

function formatDate(value: string) { return new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(value)) }

const label = 'grid min-w-0 content-start gap-1.5 text-[13px] font-medium text-ink'
const multi = 'min-h-28 w-full rounded-ctl! border border-line-2 bg-surface px-1.5 py-1.5 text-sm text-ink shadow-xs outline-none focus:border-primary focus:shadow-ring [&>option]:rounded-md [&>option]:px-2 [&>option]:py-1 [&>option:checked]:bg-primary-transparent [&>option:checked]:text-primary'
const SCOPE_TONE: Record<string, string> = { company: 'primary', hr_confidential: 'terminated', teams: 'paused', employees: 'probation' }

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

  async function saveFolder(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError('')
    try { if (folderEditor === 'new') await api.createDocumentFolder(folderName); else if (folderEditor) await api.renameDocumentFolder(folderEditor.uuid, folderName, folderEditor.version); setFolderEditor(null); await load() }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Không lưu được thư mục.') }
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

  const totalDocuments = folders.reduce((sum, item) => sum + item.document_count, 0)
  const categories = new Set(documents.map(item => item.category).filter(Boolean)).size
  const latest = documents.reduce<string>((best, item) => item.updated_at > best ? item.updated_at : best, '')
  const archived = documents.filter(item => item.is_archived).length

  return <section className="tw grid gap-5 pb-12" aria-busy={loading || busy}>
    <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="grid min-w-0 gap-1">
        <nav aria-label="Đường dẫn" className="flex min-h-5 items-center gap-1 text-xs text-ink-3">
          {folderUuid ? <button type="button" className="cursor-pointer rounded font-medium text-ink-2 hover:text-primary hover:underline disabled:opacity-50" disabled={busy} onClick={()=>{setFolderUuid(null);setSelected(null);setShowComposer(false)}}>Tài liệu /</button>
            : <><span>MRERP</span><AppIcon name="chevronRight" size={12}/><span>Văn phòng</span></>}
        </nav>
        <h1 className="flex min-w-0 items-center gap-2.5 text-[22px] leading-tight font-semibold tracking-[-0.01em] text-ink [overflow-wrap:anywhere]">{folderUuid && <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-warning-transparent text-warning"><AppIcon name="folder" size={17}/></span>}{folderUuid?folder?.name??'Tài liệu':'Tài liệu'}</h1>
        <p className="text-sm text-ink-2">{folderUuid ? 'Mỗi tài liệu là một liên kết, mở ở tab mới. Phạm vi quyết định ai thấy.' : 'Thư viện liên kết nội bộ theo thư mục, chia sẻ theo Team, người hoặc toàn công ty.'}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-ctl border border-line-2 bg-surface px-3 text-[13px] font-medium text-ink-2 shadow-xs hover:bg-surface-2"><input type="checkbox" className="size-4 accent-primary" checked={includeArchived} onChange={event=>setIncludeArchived(event.target.checked)}/>Hiện lưu trữ</label>
        {!folderUuid&&canManageAll&&<Button variant="primary" icon="plus" disabled={busy} onClick={()=>{setFolderEditor('new');setFolderName('')}}>Tạo thư mục</Button>}
        {canUpload&&(folderUuid||(!loading&&!folders.length))&&<Button variant={showComposer ? 'secondary' : 'primary'} icon={showComposer ? 'close' : 'plus'} disabled={busy} onClick={()=>setShowComposer(!showComposer)}>{showComposer?'Đóng biểu mẫu':'Tạo tài liệu'}</Button>}
      </div>
    </header>

    <div className="grid grid-cols-3 gap-4 max-lg:grid-cols-2 max-sm:gap-2.5">
      {folderUuid ? <>
        <StatCard icon="documents" label="Tài liệu" tone="primary" loading={loading} value={documents.length} hint={includeArchived ? `${archived} đang lưu trữ` : 'Đang hiển thị trong thư mục'}/>
        <StatCard icon="folder" label="Phân loại" tone="warning" loading={loading} value={categories} hint="Nhóm theo ô Phân loại"/>
        <StatCard icon="calendar" label="Cập nhật gần nhất" tone="info" loading={loading} value={latest ? formatDate(latest) : '—'} hint={latest ? 'Tài liệu mới sửa nhất' : 'Chưa có tài liệu'}/>
      </> : <>
        <StatCard icon="folder" label="Thư mục" tone="warning" loading={loading} value={folders.length} hint={includeArchived ? 'Gồm cả mục lưu trữ' : 'Đang hoạt động'}/>
        <StatCard icon="documents" label="Tài liệu" tone="primary" loading={loading} value={totalDocuments} hint="Tổng trong mọi thư mục"/>
        <StatCard icon="lock" label="Quyền của bạn" tone="neutral" loading={loading} value={canManageAll ? 'Quản lý' : canUpload ? 'Phát hành' : 'Xem'} hint={canManageAll ? 'Tạo, đổi tên thư mục và mọi tài liệu' : canUpload ? 'Phát hành tài liệu cho Team' : 'Chỉ đọc tài liệu được chia sẻ'}/>
      </>}
    </div>

    {error&&<Notice onClose={() => setError('')}><span className="flex flex-wrap items-center justify-between gap-3">{error}<Button size="xs" disabled={busy||loading} onClick={()=>void load()}>Thử lại</Button></span></Notice>}

    {folderEditor&&<form className={cx(surface, 'flex animate-pop-in flex-wrap items-end gap-2.5 p-4')} onSubmit={saveFolder}>
      <label className={cx(label, 'min-w-60 flex-1')}>{folderEditor==='new'?'Thư mục mới':'Đổi tên thư mục'}<input autoFocus aria-label="Tên thư mục" className={control} required maxLength={120} value={folderName} disabled={busy} onChange={event=>setFolderName(event.target.value)}/></label>
      <Button type="submit" variant="primary" disabled={busy||!folderName.trim()}>Lưu</Button><Button disabled={busy} onClick={()=>setFolderEditor(null)}>Hủy</Button>
    </form>}

    {showComposer && <form className={cx('document-composer', surface, 'block min-w-0 animate-pop-in overflow-hidden')} onSubmit={create}>
      <header className="flex items-center gap-3 border-b border-line px-5 py-3.5">
        <span className="grid size-9 place-items-center rounded-lg bg-primary-transparent text-primary"><AppIcon name="documents" size={18}/></span>
        <div className="grid"><h3 className="text-[15px] font-semibold text-ink">Tài liệu mới</h3><p className="text-[13px] text-ink-3">{folder ? `Phát hành vào thư mục ${folder.name}` : 'Phát hành một liên kết cho đúng người'}</p></div>
      </header>
      <div className="grid gap-4 p-5 md:grid-cols-2 xl:grid-cols-4">
        <label className={label}>Tiêu đề<input className={control} required maxLength={180} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} /></label>
        <label className={label}>Phân loại<input className={control} maxLength={80} placeholder="Ví dụ: Hướng dẫn, Chính sách" value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })} /></label>
        <label className={label}>Phạm vi<select className={cx(control, 'cursor-pointer')} value={form.scope} onChange={(event) => setForm({ ...form, scope: event.target.value as InternalDocument['scope'], team_uuids: [], employee_uuids: [] })}><option value="teams">Team</option><option value="employees">Nhân sự cụ thể</option>{canManageAll && <option value="company">Toàn công ty</option>}{canManageAll && <option value="hr_confidential">HR confidential</option>}</select></label>
        {form.scope === 'teams' && <label className={label}>Team<select multiple required className={multi} value={form.team_uuids} onChange={(event) => setForm({ ...form, team_uuids: Array.from(event.target.selectedOptions, (option) => option.value) })}>{audience.teams.map((team) => <option key={team.uuid} value={team.uuid}>{team.name}</option>)}</select></label>}
        {form.scope === 'employees' && <label className={label}>Người nhận<select multiple required className={multi} value={form.employee_uuids} onChange={(event) => setForm({ ...form, employee_uuids: Array.from(event.target.selectedOptions, (option) => option.value) })}>{audience.employees.map((employee) => <option key={employee.uuid} value={employee.uuid}>{employee.display_name || employee.employee_code} · {employee.team_name ?? 'Chưa có Team'}</option>)}</select></label>}
        <label className={cx(label, 'md:col-span-2')}>Mô tả<textarea className={cx(control, 'h-auto min-h-24 resize-y py-2')} maxLength={5000} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></label>
        <label className={cx(label, 'md:col-span-2')}>Liên kết<input className={control} type="url" required maxLength={2048} placeholder="https://…" value={form.external_url} onChange={event => setForm({ ...form, external_url: event.target.value })} /></label>
      </div>
      <footer className="flex items-center justify-between gap-3 border-t border-line bg-surface-2 px-5 py-3"><small className="text-xs text-ink-3">Giữ Ctrl/Cmd để chọn nhiều Team hoặc người.</small><Button type="submit" variant="primary" icon="upload" disabled={busy || !form.external_url.trim()}>Phát hành</Button></footer>
    </form>}

    {loading ? <div role="status" className="grid grid-cols-3 gap-4 max-lg:grid-cols-2 max-sm:grid-cols-1"><span className="sr-only">Đang tải Tài liệu…</span>{[0, 1, 2, 3, 4, 5].map(i => <Skeleton key={i} className="h-[84px] rounded-card"/>)}</div>
      : !folderUuid ? <div className="document-folder-list grid grid-cols-3 items-start gap-4 max-lg:grid-cols-2 max-sm:grid-cols-1">
        {folders.map(item=><div key={item.uuid} className={cx(surface, 'group flex min-w-0 items-center transition-[border-color,box-shadow,transform] duration-150 hover:-translate-y-px hover:border-line-2')}>
          <button type="button" className="flex min-w-0 flex-1 cursor-pointer items-center gap-3.5 rounded-card! px-4 py-4 text-left outline-none focus-visible:shadow-ring disabled:opacity-50" disabled={busy} onClick={()=>{setFolderUuid(item.uuid);setFolderEditor(null);setSelected(null)}}>
            <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-warning-transparent text-warning"><AppIcon name="folder" size={22}/></span>
            <span className="grid min-w-0"><strong className="truncate text-sm font-semibold text-ink">{item.name}</strong>{' '}<small className="text-xs text-ink-3 tabular-nums">{item.document_count} tài liệu</small></span>
          </button>
          {canManageAll&&<button type="button" className="mr-2 grid size-8 shrink-0 cursor-pointer place-items-center rounded-ctl! text-ink-3 opacity-70 transition-opacity group-hover:opacity-100 hover:bg-surface-2 hover:text-ink disabled:opacity-40" aria-label={`Đổi tên ${item.name}`} disabled={busy} onClick={()=>{setFolderEditor(item);setFolderName(item.name)}}><AppIcon name="edit" size={16}/></button>}
        </div>)}
        {!folders.length&&!error&&<div className={cx(surface, 'col-span-full')}><EmptyState icon="folder" title="Chưa có thư mục." description={canManageAll ? 'Tạo thư mục đầu tiên để gom tài liệu theo chủ đề.' : 'Khi HR tạo thư mục, chúng sẽ hiện ở đây.'}/></div>}
      </div>
      : <div className={cx('grid items-start gap-4', selected && 'lg:grid-cols-[minmax(0,1fr)_360px]')}>
        <section className={cx(surface, 'min-w-0 overflow-hidden')} aria-label="Danh sách tài liệu">
          <div className={'grid h-10 grid-cols-[minmax(0,1fr)_150px_110px_100px] items-center gap-4 border-b border-line bg-surface-2 px-5 text-xs font-medium text-ink-2 max-md:hidden'}><span>Tài liệu</span><span>Phạm vi</span><span>Liên kết</span><span className="text-right">Cập nhật</span></div>
          {documents.length === 0 ? <EmptyState icon="documents" title="Chưa có tài liệu." description={canUpload ? 'Bấm "Tạo tài liệu" để phát hành liên kết đầu tiên.' : 'Thư mục này chưa có tài liệu bạn được xem.'}/> : documents.map((document) => { const direct = !!document.external_url && !document.is_archived; const Row = direct ? 'a' : 'button'; const picked = selected?.uuid === document.uuid
            return <Row key={document.uuid} href={direct ? document.external_url : undefined} target={direct ? '_blank' : undefined} rel={direct ? 'noopener noreferrer' : undefined} aria-expanded={picked} aria-controls="document-inspector" onClick={direct ? undefined : () => openDocument(document)}
              className={cx('document-row grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_150px_110px_100px] items-center gap-4 border-b border-line px-5 py-3 text-left text-ink no-underline transition-colors duration-100 last:border-b-0 max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-2 max-md:px-4',
                picked ? 'bg-primary-transparent' : 'bg-surface hover:bg-surface-2', document.is_archived && 'opacity-70')}>
              <span className="flex min-w-0 items-center gap-3 max-md:col-span-2">
                <i className={cx('grid size-9 shrink-0 place-items-center rounded-lg not-italic', document.is_archived ? 'bg-surface-2 text-ink-3' : 'bg-primary-transparent text-primary')}><AppIcon name="documents" size={17}/></i>
                <span className="grid min-w-0"><strong className="text-sm font-semibold text-ink [overflow-wrap:anywhere]">{document.title}</strong><small className="truncate text-xs text-ink-3">{document.category || 'Chưa phân loại'} · {document.owner_name}{document.is_archived ? ' · Đã lưu trữ' : ''}</small></span>
              </span>
              <span className="min-w-0"><Badge tone={SCOPE_TONE[document.scope] ?? 'neutral'} className="max-w-full truncate">{document.scope_label}</Badge></span>
              <span className="inline-flex items-center gap-1 text-[13px] font-medium text-primary max-md:hidden">Mở liên kết ↗</span>
              <time className="text-right text-xs text-ink-3 tabular-nums">{formatDate(document.updated_at)}</time>
            </Row> })}
        </section>
        {selected && <aside className={cx(surface, 'relative grid min-w-0 animate-slide-in gap-4 p-5 outline-none focus-visible:shadow-ring lg:sticky lg:top-4')} id="document-inspector" ref={inspectorRef} role="dialog" aria-modal="false" aria-label={`Chi tiết tài liệu ${selected.title}`} tabIndex={-1} onKeyDown={(event) => { if (event.key === 'Escape') closeDocument() }}>
          <button type="button" className="absolute top-3 right-3 grid size-8 cursor-pointer place-items-center rounded-ctl! text-ink-3 hover:bg-surface-2 hover:text-ink" aria-label="Đóng chi tiết tài liệu" onClick={closeDocument}><AppIcon name="close" size={16}/></button>
          <header className="flex items-start gap-3 pr-8"><span className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary-transparent text-primary"><AppIcon name="documents" size={22}/></span><div className="grid min-w-0 gap-0.5"><h3 className="text-base leading-snug font-semibold text-ink [overflow-wrap:anywhere]">{selected.title}</h3><p className="text-[13px] text-ink-3">{selected.scope_label} · {selected.owner_name}</p></div></header>
          {selected.description && <p className="text-sm whitespace-pre-line text-ink-2">{selected.description}</p>}
          <div className="grid gap-1 rounded-card bg-surface-2 px-3.5 py-3 ring-1 ring-line ring-inset"><strong className="text-xs font-semibold tracking-wide text-ink-3 uppercase">Ai đang được xem?</strong><p className="text-[13px] text-ink">{selected.scope === 'company' ? 'Toàn công ty' : selected.scope === 'hr_confidential' ? 'HR confidential' : [...selected.audience_team_names, ...selected.audience_employee_names].join(' · ')}</p></div>
          <dl className="grid grid-cols-2 gap-3 text-[13px]"><div className="grid gap-0.5"><dt className="text-xs text-ink-3">Phân loại</dt><dd className="font-medium text-ink">{selected.category || 'Chưa phân loại'}</dd></div><div className="grid gap-0.5"><dt className="text-xs text-ink-3">Cập nhật</dt><dd className="font-medium text-ink tabular-nums">{formatDate(selected.updated_at)}</dd></div></dl>
          {selected.external_url && <a className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline" href={selected.external_url} target="_blank" rel="noopener noreferrer">Mở liên kết <AppIcon name="external" size={15}/></a>}
          {selected.can_manage && <Button variant={selected.is_archived ? 'primary' : 'secondary'} className="w-full" icon={selected.is_archived ? 'returned' : 'archive'} disabled={busy} onClick={() => void toggleArchive(selected)}>{selected.is_archived ? 'Khôi phục tài liệu' : 'Lưu trữ 30 ngày'}</Button>}
        </aside>}
      </div>}
  </section>
}
