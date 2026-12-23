import { useEffect, useState, type FormEvent } from 'react'
import { toast } from '../ui/kit'
import { cx } from '../ui/tw'
import { tb } from './api'
import { Avatar, INP, LABEL, Modal, ModalHeader, PRIORITIES, PRIORITY_ICONS, STATUSES, fieldOptions, iconText, parseSchema, vnIncludes } from './shared'
import { Steps, withStep, type TodoStep } from './steps'
import type { TbAssignee, TbField, TbGroup, TbPerson, TbTask, TbType } from './types'

export type TaskForm = { title: string; description: string; priority: string; due_date: string; status: string; group_id: string; type_id: string; custom_fields: Record<string, unknown>; steps?: string[] }
export type PickedAssignee = { user_id: string; full_name?: string | null; username?: string | null }

/** Custom field inputs of a type's fields_schema (work.mrecom CreateTaskModal "Thông tin bổ sung"). */
export function CustomFieldInputs({ schema, values, onChange, title }: { schema: TbField[]; values: Record<string, unknown>; onChange: (key: string, value: unknown) => void; title: string }) {
  if (!schema.length) return null
  return <div className="grid gap-3 rounded-lg border border-primary/20 bg-primary-transparent/50 p-3">
    <p className="text-xs font-semibold text-primary">📝 Thông tin bổ sung <span className="font-normal opacity-80">({title})</span></p>
    {schema.map((field) => {
      const value = values[field.key]
      const text = value === undefined || value === null ? '' : String(value)
      return <div key={field.key}>
        <label className="mb-1 block text-xs font-semibold text-ink-2">{field.label}{field.required && <span className="ml-0.5 text-danger">*</span>}</label>
        {field.type === 'textarea' ? <textarea className={INP} rows={2} value={text} required={field.required} onChange={(e) => onChange(field.key, e.target.value)}/>
          : field.type === 'select' ? <select className={INP} value={text} required={field.required} onChange={(e) => onChange(field.key, e.target.value)}>
            <option value="">— Chọn —</option>{fieldOptions(field).map((opt) => <option key={opt} value={opt}>{opt}</option>)}
          </select>
          : field.type === 'checkbox' ? <label className="flex cursor-pointer items-center gap-2"><input type="checkbox" checked={!!value} onChange={(e) => onChange(field.key, e.target.checked)} className="size-4 rounded border-line-2 accent-primary"/><span className="text-sm text-ink">Có</span></label>
          : <input className={INP} type={field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : field.type === 'url' ? 'url' : 'text'} placeholder={field.type === 'url' ? 'https://...' : undefined} value={text} required={field.required} onChange={(e) => onChange(field.key, e.target.value)}/>}
      </div>
    })}
  </div>
}

/** Tạo / chỉnh sửa task (work.mrecom Tasks.jsx TaskModal). Status buttons only when editing. */
export function TaskModal({ task, people, currentUserId, onSave, onClose }: {
  task?: Partial<TbTask> & { assignees?: TbAssignee[] }
  people: TbPerson[]
  currentUserId: string
  onSave: (form: TaskForm, assignees: PickedAssignee[], id?: string) => Promise<void>
  onClose: () => void
}) {
  const isEdit = !!task?.id
  const [form, setForm] = useState<TaskForm>({
    title: task?.title || '',
    description: task?.description || '',
    priority: task?.priority || 'normal',
    due_date: task?.due_date ? task.due_date.slice(0, 10) : '',
    status: task?.status || 'todo',
    group_id: task?.group_id || '',
    type_id: task?.type_id || '',
    custom_fields: (task?.custom_fields as Record<string, unknown>) || {},
  })
  const [search, setSearch] = useState('')
  const [assignees, setAssignees] = useState<PickedAssignee[]>(task?.assignees?.map((a) => ({ user_id: a.user_id, full_name: a.full_name, username: a.username })) || [])
  const [saving, setSaving] = useState(false)
  const [steps, setSteps] = useState<TodoStep[]>([])
  const [groups, setGroups] = useState<TbGroup[]>([])
  const [types, setTypes] = useState<TbType[]>([])

  useEffect(() => { tb.groups().then(setGroups).catch(() => {}) }, [])
  useEffect(() => {
    let active = true
    if (!form.group_id) { setTypes([]); setForm((f) => (f.type_id ? { ...f, type_id: '' } : f)); return }
    tb.group(form.group_id).then((g) => {
      if (!active) return
      const list = g.types || []
      setTypes(list)
      setForm((f) => ({ ...f, type_id: list.some((t) => t.id === f.type_id) ? f.type_id : '' }))
    }).catch(() => { if (active) setTypes([]) })
    return () => { active = false }
  }, [form.group_id])

  const selectedType = types.find((t) => t.id === form.type_id)
  const schema = parseSchema(selectedType?.fields_schema)
  const matches = people
    .filter((p) => search && (vnIncludes(p.full_name, search) || vnIncludes(p.username, search)))
    .filter((p) => !assignees.some((a) => a.user_id === p.id))
    .slice(0, 8)
  const set = <K extends keyof TaskForm>(key: K, value: TaskForm[K]) => setForm((f) => ({ ...f, [key]: value }))
  const add = (p: TbPerson) => { setAssignees((prev) => [...prev, { user_id: p.id, full_name: p.full_name, username: p.username }]); setSearch('') }
  const remove = (id: string) => { if (id === currentUserId && !isEdit) return; setAssignees((prev) => prev.filter((a) => a.user_id !== id)) }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!form.title.trim()) { toast('Nhập tiêu đề task', 'danger'); return }
    setSaving(true)
    try { await onSave({ ...form, custom_fields: schema.length ? form.custom_fields : {}, ...(isEdit ? {} : { steps: steps.map((s) => s.title) }) }, assignees, task?.id); onClose() }
    catch (reason) { toast(reason instanceof Error ? reason.message : 'Lỗi', 'danger') }
    finally { setSaving(false) }
  }

  return <Modal onClose={onClose} className="max-w-lg" z="z-[90]">
    <ModalHeader title={isEdit ? 'Chỉnh sửa task' : 'Tạo task mới'} onClose={onClose}/>
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <div className="grid flex-1 gap-4 overflow-y-auto p-5">
        <div><label className={LABEL} htmlFor="tb-title">Tiêu đề *</label>
          <input id="tb-title" autoFocus className={cx(INP, 'py-2.5 font-medium')} value={form.title} onChange={(e) => set('title', e.target.value)} placeholder="Tên công việc..."/></div>
        <div><label className={LABEL} htmlFor="tb-desc">Mô tả</label>
          <textarea id="tb-desc" rows={4} className={cx(INP, 'resize-none py-2.5')} value={form.description} onChange={(e) => set('description', e.target.value)} placeholder="Mô tả chi tiết công việc..."/></div>
        {!isEdit && <div><span className={LABEL}>Các bước</span>
          <div className="rounded-lg border border-line-2 px-3 py-1"><Steps steps={steps} edit tick={false} className="" onSave={(step) => setSteps((l) => withStep(l, step))}/></div></div>}
        <div className="grid grid-cols-2 gap-3">
          <div><label className={LABEL} htmlFor="tb-pri">Mức độ ưu tiên</label>
            <select id="tb-pri" className={cx(INP, 'py-2.5')} value={form.priority} onChange={(e) => set('priority', e.target.value)}>{PRIORITIES.map((p) => <option key={p.key} value={p.key}>{PRIORITY_ICONS[p.key]} {p.label}</option>)}</select></div>
          <div><label className={LABEL} htmlFor="tb-due">Hạn hoàn thành</label>
            <input id="tb-due" type="date" className={cx(INP, 'py-2.5')} value={form.due_date} onChange={(e) => set('due_date', e.target.value)}/></div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className={LABEL} htmlFor="tb-group">Nhóm tác vụ</label>
            <select id="tb-group" className={cx(INP, 'py-2.5')} value={form.group_id} onChange={(e) => set('group_id', e.target.value)}>
              <option value="">— Không có —</option>{groups.map((g) => <option key={g.id} value={g.id}>{iconText(g.icon) ? `${iconText(g.icon)} ` : ''}{g.name}</option>)}
            </select></div>
          <div><label className={LABEL} htmlFor="tb-type">Phân loại</label>
            <select id="tb-type" className={cx(INP, 'py-2.5')} value={form.type_id} disabled={!form.group_id || types.length === 0} onChange={(e) => setForm((f) => ({ ...f, type_id: e.target.value, custom_fields: {} }))}>
              <option value="">— Không có —</option>{types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select></div>
        </div>
        <CustomFieldInputs schema={schema} values={form.custom_fields} title={`${iconText(selectedType?.icon)} ${selectedType?.name ?? ''}`.trim()} onChange={(key, value) => setForm((f) => ({ ...f, custom_fields: { ...f.custom_fields, [key]: value } }))}/>
        {isEdit && <div><span className={LABEL}>Trạng thái</span>
          <div className="flex flex-wrap gap-2">{STATUSES.map((s) => <button key={s.key} type="button" aria-pressed={form.status === s.key} onClick={() => set('status', s.key)}
            className={cx('inline-flex cursor-pointer items-center rounded-lg border px-3 py-1.5 text-xs font-medium transition', form.status === s.key ? cx(s.badge, s.ring, 'border-2') : 'border-transparent bg-surface-2 text-ink-3 hover:text-ink-2')}>
            <span className={cx('mr-1.5 inline-block size-1.5 rounded-full', s.dot)}/>{s.label}</button>)}</div>
        </div>}
        <div><span className={cx(LABEL, 'mb-2')}>Người thực hiện</span>
          {assignees.length > 0 && <div className="mb-2 flex flex-wrap gap-2">{assignees.map((a) => <span key={a.user_id} className="flex items-center gap-1.5 rounded-full border border-primary bg-primary-transparent py-0.5 pr-2 pl-1">
            <Avatar name={a.full_name || a.username} seed={a.user_id} size={22}/>
            <span className="text-xs font-medium text-primary">{a.full_name || a.username}</span>
            <button type="button" aria-label={`Bỏ ${a.full_name || a.username}`} onClick={() => remove(a.user_id)} className="ml-0.5 cursor-pointer text-primary/60 hover:text-danger">✕</button>
          </span>)}</div>}
          <div className="relative">
            <input className={INP} placeholder="Tìm nhân viên để thêm..." value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Tìm nhân viên để thêm"/>
            {matches.length > 0 && <div className="absolute right-0 bottom-full left-0 z-50 mb-1 max-h-52 overflow-y-auto rounded-lg border border-line bg-surface shadow-pop">
              {matches.map((p) => <button key={p.id} type="button" onMouseDown={(e) => { e.preventDefault(); add(p) }} className="flex w-full cursor-pointer items-center gap-3 px-3 py-2.5 text-left hover:bg-primary-transparent">
                <Avatar name={p.full_name} seed={p.id} size={24}/>
                <span className="min-w-0"><span className="block text-sm font-medium text-ink">{p.full_name}</span><span className="block text-xs text-ink-3">{p.position || p.department_name || p.username}</span></span>
              </button>)}
            </div>}
          </div>
        </div>
      </div>
      <div className="flex gap-3 border-t border-line px-5 py-4">
        <button type="button" onClick={onClose} className="h-10 flex-1 cursor-pointer rounded-lg border border-line-2 text-sm font-medium text-ink hover:bg-surface-2">Hủy</button>
        <button type="submit" disabled={saving || !form.title.trim()} className="flex h-10 flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg bg-primary text-sm font-medium text-white hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50">
          {saving && <span className="size-4 animate-spin rounded-full border-2 border-white border-t-transparent"/>}{isEdit ? 'Cập nhật' : 'Tạo task'}
        </button>
      </div>
    </form>
  </Modal>
}
