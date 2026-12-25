import { useEffect, useState, type FormEvent } from 'react'
import type { StagedAttachment } from '../calendar/types'
import { AppIcon } from '../components/AppIcon'
import { AttachField } from '../components/AttachField'
import { Combobox } from '../ui/combobox'
import { Select, toast } from '../ui/kit'
import { cx } from '../ui/tw'
import { tb } from './api'
import { Avatar, INP, LABEL_SOFT, Modal, ModalHeader, PRIORITIES, STATUSES, fieldOptions, iconText, parseSchema } from './shared'
import { Steps, withStep, type TodoStep } from './steps'
import type { TbAssignee, TbField, TbGroup, TbPerson, TbTask, TbType } from './types'

export type TaskForm = { title: string; description: string; priority: string; due_date: string; status: string; group_id: string; type_id: string; custom_fields: Record<string, unknown>; steps?: string[]; attachments_add?: StagedAttachment[]; files?: File[] }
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
          : field.type === 'select' ? <Select wrapperClassName="w-full" className={INP} value={text} required={field.required} onChange={(e) => onChange(field.key, e.target.value)}>
            <option value="">— Chọn —</option>{fieldOptions(field).map((opt) => <option key={opt} value={opt}>{opt}</option>)}
          </Select>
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
  const [assignees, setAssignees] = useState<PickedAssignee[]>(task?.assignees?.map((a) => ({ user_id: a.user_id, full_name: a.full_name, username: a.username })) || [])
  const [saving, setSaving] = useState(false)
  const [staged, setStaged] = useState<StagedAttachment[]>([])
  const [files, setFiles] = useState<File[]>([])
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
  const candidates = people.filter((p) => isEdit || p.id !== currentUserId)
  const candidateIds = new Set(candidates.map((p) => p.id))
  const set = <K extends keyof TaskForm>(key: K, value: TaskForm[K]) => setForm((f) => ({ ...f, [key]: value }))
  const remove = (id: string) => { if (id === currentUserId && !isEdit) return; setAssignees((prev) => prev.filter((a) => a.user_id !== id)) }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!form.title.trim()) { toast('Nhập tiêu đề task', 'danger'); return }
    setSaving(true)
    try { await onSave({ ...form, custom_fields: schema.length ? form.custom_fields : {}, ...(isEdit ? {} : { steps: steps.map((s) => s.title) }), attachments_add: staged, files }, assignees, task?.id); onClose() }
    catch (reason) { toast(reason instanceof Error ? reason.message : 'Lỗi', 'danger') }
    finally { setSaving(false) }
  }

  return <Modal top onClose={onClose} className="max-w-lg max-sm:max-h-[94dvh]" z="z-[90] max-sm:p-2">
    <ModalHeader title={isEdit ? 'Chỉnh sửa task' : 'Tạo task'} onClose={onClose}/>
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <div className="grid flex-1 gap-4 overflow-y-auto p-5">
        <input id="tb-title" autoFocus aria-label="Tiêu đề" className={cx(INP, 'py-2.5 text-base font-medium')} value={form.title} onChange={(e) => set('title', e.target.value)} placeholder="Tên công việc"/>
        <div><label className={LABEL_SOFT} htmlFor="tb-people">Giao cho</label>
          <Combobox
            id="tb-people"
            multiple
            aria-label="Giao cho"
            placeholder="Chọn người"
            display=""
            className={cx(INP, 'py-2.5 pr-8 pl-9')}
            value={assignees.map((a) => a.user_id)}
            groups={[{
              label: 'Nhân sự',
              options: candidates.map((p) => ({
                value: p.id,
                label: p.full_name,
                hint: [p.position, p.department_name].filter(Boolean).join(' · ') || p.username || undefined,
                keywords: [p.username, p.position, p.department_name].filter(Boolean).join(' '),
                icon: <Avatar name={p.full_name} seed={p.id} size={26}/>,
              })),
            }]}
            onValueChange={(nextIds) => {
              const keptExtra = assignees.filter((a) => !candidateIds.has(a.user_id))
              const picked = nextIds
                .filter((id) => candidateIds.has(id))
                .map((id) => assignees.find((a) => a.user_id === id) ?? candidates.find((p) => p.id === id))
                .filter((x): x is TbPerson | PickedAssignee => !!x)
                .map((x) => 'id' in x ? { user_id: x.id, full_name: x.full_name, username: x.username } : x)
              setAssignees([...keptExtra, ...picked])
            }}
          />
          {assignees.length > 0 && <div className="mt-2 flex flex-wrap gap-1.5">{assignees.map((a) => <span key={a.user_id} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-primary-transparent pl-1 text-xs font-medium text-ink">
            <Avatar name={a.full_name || a.username} seed={a.user_id} size={22}/>{a.full_name || a.username}
            <button type="button" aria-label={`Bỏ ${a.full_name || a.username}`} onClick={() => remove(a.user_id)} className="grid size-8 cursor-pointer place-items-center text-ink-3 hover:text-danger"><AppIcon name="close" size={11}/></button>
          </span>)}</div>}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className={LABEL_SOFT} htmlFor="tb-due">Hạn</label>
            <input id="tb-due" type="date" className={cx(INP, 'py-2.5')} value={form.due_date} onChange={(e) => set('due_date', e.target.value)}/></div>
          <div><label className={LABEL_SOFT} htmlFor="tb-pri">Ưu tiên</label>
            <Select id="tb-pri" wrapperClassName="w-full" className={cx(INP, 'py-2.5')} value={form.priority} onChange={(e) => set('priority', e.target.value)}>{PRIORITIES.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}</Select></div>
        </div>
        <textarea id="tb-desc" rows={2} aria-label="Mô tả" className={cx(INP, 'min-h-[64px] py-2.5')} value={form.description} onChange={(e) => set('description', e.target.value)} placeholder="Mô tả"/>
        <div><span className={LABEL_SOFT}>Tài liệu và link</span><AttachField staged={staged} onStaged={setStaged} files={files} onFiles={setFiles}/></div>
        {!isEdit && <div><span className={LABEL_SOFT}>Các bước</span>
          <div className="rounded-lg border border-line-2 px-3 py-1"><Steps steps={steps} edit tick={false} className="" onSave={(step) => setSteps((l) => withStep(l, step))}/></div></div>}
        <div className={cx('grid gap-3', types.length > 0 && 'grid-cols-2')}>
          <div><label className={LABEL_SOFT} htmlFor="tb-group">Nhóm</label>
            <Combobox
              id="tb-group"
              aria-label="Nhóm"
              placeholder="Không có"
              className={cx(INP, 'py-2.5 pr-8 pl-9')}
              value={form.group_id || 'none'}
              groups={[{
                label: 'Nhóm',
                options: [
                  { value: 'none', label: 'Không có' },
                  ...groups.map((g) => ({ value: g.id, label: iconText(g.icon) ? `${iconText(g.icon)} ${g.name}` : g.name })),
                ],
              }]}
              onValueChange={(val) => set('group_id', val === 'none' || !val ? '' : val)}
            /></div>
          {types.length > 0 && <div><label className={LABEL_SOFT} htmlFor="tb-type">Phân loại</label>
            <Select id="tb-type" wrapperClassName="w-full" className={cx(INP, 'py-2.5')} value={form.type_id} onChange={(e) => setForm((f) => ({ ...f, type_id: e.target.value, custom_fields: {} }))}>
              <option value="">Không có</option>{types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </Select></div>}
        </div>
        <CustomFieldInputs schema={schema} values={form.custom_fields} title={`${iconText(selectedType?.icon)} ${selectedType?.name ?? ''}`.trim()} onChange={(key, value) => setForm((f) => ({ ...f, custom_fields: { ...f.custom_fields, [key]: value } }))}/>
        {isEdit && <div><span className={LABEL_SOFT}>Trạng thái</span>
          <div className="flex flex-wrap gap-2">{STATUSES.map((s) => <button key={s.key} type="button" aria-pressed={form.status === s.key} onClick={() => set('status', s.key)}
            className={cx('inline-flex cursor-pointer items-center rounded-lg border px-3 py-1.5 text-xs font-medium transition', form.status === s.key ? cx(s.badge, s.ring, 'border-2') : 'border-transparent bg-surface-2 text-ink-3 hover:text-ink-2')}>
            <span className={cx('mr-1.5 inline-block size-1.5 rounded-full', s.dot)}/>{s.label}</button>)}</div>
        </div>}
      </div>
      <div className="flex gap-3 border-t border-line px-5 py-4">
        <button type="button" onClick={onClose} className="h-10 flex-1 cursor-pointer text-center rounded-lg border border-line-2 text-sm font-medium text-ink hover:bg-surface-2">Hủy</button>
        <button type="submit" disabled={saving || !form.title.trim()} className="flex h-10 flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg bg-primary text-sm font-medium text-white hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50">
          {saving && <span className="size-4 animate-spin rounded-full border-2 border-white border-t-transparent"/>}{isEdit ? 'Cập nhật' : 'Tạo task'}
        </button>
      </div>
    </form>
  </Modal>
}
