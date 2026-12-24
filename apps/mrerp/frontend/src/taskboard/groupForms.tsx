// Nhóm tác vụ dialogs (work.mrecom TaskGroups.jsx): create/edit group, members, types with custom fields.
import { useState, type FormEvent } from 'react'
import { Button, Select, toast } from '../ui/kit'
import { cx } from '../ui/tw'
import { errorText, tb, type TypePayload } from './api'
import { Avatar, EmojiIcon, INP, LABEL_SOFT, Modal, ModalHeader, PRESET_COLORS, PRESET_ICONS, fieldOptions, parseSchema, useConfirm, vnIncludes } from './shared'
import type { TbField, TbGroup, TbMember, TbPerson, TbType } from './types'

function ColorPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return <div className="flex flex-wrap gap-2">
    {PRESET_COLORS.map((c) => <button key={c} type="button" aria-label={`Màu ${c}`} aria-pressed={value === c} onClick={() => onChange(c)}
      className={cx('size-7 cursor-pointer rounded-full transition', value === c ? 'ring-2 ring-ink ring-offset-2' : 'hover:scale-110')} style={{ backgroundColor: c }}/>)}
  </div>
}

function IconPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return <div className="flex flex-wrap gap-1">
    {PRESET_ICONS.map((i) => <button key={i} type="button" aria-pressed={value === i} onClick={() => onChange(i)}
      className={cx('grid size-8 cursor-pointer place-items-center rounded-lg border text-base', value === i ? 'border-primary bg-primary-transparent' : 'border-transparent hover:bg-surface-2')}>{i}</button>)}
  </div>
}

function Preview({ icon, color, name, description }: { icon: string; color: string; name: string; description: string }) {
  return <div className="flex items-center gap-3 rounded-lg border border-line p-3">
    <div className="grid size-10 shrink-0 place-items-center rounded-lg" style={{ backgroundColor: `${color}20` }}><EmojiIcon value={icon} size={20}/></div>
    <div className="min-w-0"><p className="truncate text-sm font-semibold text-ink">{name}</p><p className="truncate text-xs text-ink-3">{description}</p></div>
  </div>
}

export function GroupFormModal({ initial, defaultCategory, onSave, onClose }: {
  initial?: TbGroup; defaultCategory?: 'personal' | 'work'; onSave: (group: TbGroup) => void; onClose: () => void
}) {
  const [form, setForm] = useState({
    name: initial?.name || '', description: initial?.description || '', icon: initial?.icon || '📋',
    color: initial?.color || '#6366f1', category: initial?.category || defaultCategory || 'personal',
  })
  const [saving, setSaving] = useState(false)
  const set = (key: keyof typeof form, value: string) => setForm((f) => ({ ...f, [key]: value }))
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!form.name.trim()) return toast('Tên nhóm là bắt buộc', 'danger')
    setSaving(true)
    try {
      const group = initial ? await tb.updateGroup(initial.id, form) : await tb.createGroup(form)
      toast(initial ? 'Đã cập nhật nhóm' : 'Đã tạo nhóm')
      onSave(group)
    } catch (reason) { toast(errorText(reason), 'danger') }
    finally { setSaving(false) }
  }
  return <Modal onClose={onClose} className="max-w-lg">
    <ModalHeader title={initial ? 'Chỉnh sửa nhóm' : 'Tạo nhóm tác vụ mới'} onClose={onClose}/>
    <form onSubmit={submit} className="grid min-h-0 gap-4 overflow-y-auto p-5">
      <Preview icon={form.icon} color={form.color} name={form.name || 'Tên nhóm...'} description={form.description || 'Mô tả nhóm...'}/>
      <label><span className={LABEL_SOFT}>Tên nhóm *</span><input className={INP} required maxLength={120} value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="VD: Log Acc TTS, Proxy, Báo cáo..."/></label>
      <label><span className={LABEL_SOFT}>Mô tả</span><input className={INP} value={form.description} onChange={(e) => set('description', e.target.value)} placeholder="Mô tả ngắn về nhóm..."/></label>
      <div><span className={LABEL_SOFT}>Icon nhóm</span><IconPicker value={form.icon} onChange={(v) => set('icon', v)}/></div>
      <div><span className={LABEL_SOFT}>Màu nhóm</span><ColorPicker value={form.color} onChange={(v) => set('color', v)}/></div>
      <div><span className={LABEL_SOFT}>Phân loại</span>
        <div className="flex gap-2">
          {([['personal', '👤 Cá nhân'], ['work', '💼 Công việc']] as const).map(([key, label]) =>
            <Button key={key} className="flex-1" variant={form.category === key ? 'primary' : 'secondary'} onClick={() => set('category', key)}>{label}</Button>)}
        </div>
      </div>
      <div className="flex gap-2">
        <Button className="flex-1" onClick={onClose}>Hủy</Button>
        <Button className="flex-1" variant="primary" type="submit" busy={saving}>{initial ? 'Cập nhật' : 'Tạo nhóm'}</Button>
      </div>
    </form>
  </Modal>
}

export function MembersModal({ group, people, canManage, onClose, onUpdated }: {
  group: TbGroup; people: TbPerson[]; canManage: boolean; onClose: () => void; onUpdated: () => void
}) {
  const [members, setMembers] = useState<TbMember[]>(group.members || [])
  const [search, setSearch] = useState('')
  const [adding, setAdding] = useState(false)
  const [confirm, dialog] = useConfirm()
  const taken = new Set(members.map((m) => m.user_id))
  const available = people.filter((p) => !taken.has(p.id) && (vnIncludes(p.full_name, search) || vnIncludes(p.username, search)))
  const run = async (work: () => Promise<unknown>, done: () => void) => {
    try { await work(); done(); onUpdated() } catch (reason) { toast(errorText(reason), 'danger') }
  }
  const add = async (p: TbPerson) => {
    setAdding(true)
    await run(() => tb.addMember(group.id, p.id), () => {
      setMembers((list) => [...list, { user_id: p.id, full_name: p.full_name, username: p.username, role: 'member', department_name: p.department_name }])
      toast(`Đã thêm ${p.full_name}`)
    })
    setAdding(false)
  }
  const remove = async (m: TbMember) => {
    if (!(await confirm(`Xóa ${m.full_name || m.username} khỏi nhóm?`, { danger: true, confirmLabel: 'Xóa' }))) return
    await run(() => tb.removeMember(group.id, m.user_id), () => { setMembers((list) => list.filter((x) => x.user_id !== m.user_id)); toast('Đã xóa thành viên') })
  }
  const toggle = (m: TbMember) => {
    const role = m.role === 'owner' ? 'member' : 'owner'
    return run(() => tb.setMemberRole(group.id, m.user_id, role), () => setMembers((list) => list.map((x) => x.user_id === m.user_id ? { ...x, role } : x)))
  }
  return <Modal onClose={onClose} className="max-w-lg">
    <ModalHeader title="Thành viên nhóm" subtitle={`${group.name} · ${members.length} thành viên`} onClose={onClose}/>
    <div className="grid min-h-0 gap-4 overflow-y-auto p-5">
      <div className="grid gap-1.5">
        <p className={LABEL_SOFT}>Thành viên hiện tại</p>
        {members.map((m) => <div key={m.user_id} className="flex items-center gap-2.5 rounded-lg border border-line px-3 py-2">
          <Avatar name={m.full_name || m.username} seed={m.user_id} size={28}/>
          <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-ink">{m.full_name || m.username}</p><p className="truncate text-xs text-ink-3">{m.department_name || m.username}</p></div>
          {m.role === 'owner' && <span className="rounded-full bg-warning-transparent px-2 py-0.5 text-xs font-semibold text-warning">Owner</span>}
          {canManage && <>
            <Button size="sm" onClick={() => toggle(m)} title={m.role === 'owner' ? 'Đổi sang Member' : 'Đặt làm Owner'}>{m.role === 'owner' ? '↓ Member' : '↑ Owner'}</Button>
            <Button size="sm" variant="danger" aria-label={`Xóa ${m.full_name || m.username}`} onClick={() => remove(m)}>✕</Button>
          </>}
        </div>)}
      </div>
      {canManage && <div className="grid gap-1.5">
        <p className={LABEL_SOFT}>Thêm thành viên</p>
        <input className={INP} placeholder="Tìm kiếm nhân viên..." value={search} onChange={(e) => setSearch(e.target.value)}/>
        <div className="grid max-h-56 gap-0.5 overflow-y-auto">
          {available.slice(0, 20).map((p) => <button key={p.id} type="button" disabled={adding} onClick={() => add(p)} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-surface-2 disabled:opacity-50">
            <Avatar name={p.full_name} seed={p.id} size={26}/>
            <span className="min-w-0 flex-1"><span className="block truncate text-sm text-ink">{p.full_name}</span><span className="block truncate text-xs text-ink-3">{p.department_name || p.username}</span></span>
            <span className="text-xs font-semibold text-primary">+ Thêm</span>
          </button>)}
          {available.length === 0 && <p className="py-3 text-center text-sm text-ink-3">Không có nhân viên nào để thêm</p>}
        </div>
      </div>}
    </div>
    {dialog}
  </Modal>
}

const FIELD_TYPES: [TbField['type'], string][] = [
  ['text', 'Văn bản ngắn'], ['textarea', 'Văn bản dài'], ['number', 'Số'], ['select', 'Chọn 1 giá trị'], ['date', 'Ngày'], ['url', 'Đường dẫn'], ['checkbox', 'Có / Không'],
]
const typeLabel = (key: string) => FIELD_TYPES.find(([k]) => k === key)?.[1] ?? key
const slugify = (s: string) => `${s.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '').slice(0, 30)}_${Date.now().toString(36).slice(-4)}`
const EMPTY_FIELD = { key: '', label: '', type: 'text' as TbField['type'], required: false, options: '' }

function FieldBuilder({ fields, onChange }: { fields: TbField[]; onChange: (fields: TbField[]) => void }) {
  const [editing, setEditing] = useState<number | 'new' | null>(null)
  const [field, setField] = useState(EMPTY_FIELD)
  const close = () => { setEditing(null); setField(EMPTY_FIELD) }
  const save = () => {
    if (!field.label.trim()) return toast('Tên trường là bắt buộc', 'danger')
    if (typeof editing === 'number') onChange(fields.map((f, i) => i === editing ? { ...field, key: f.key } : f))
    else onChange([...fields, { ...field, key: slugify(field.label) }])
    close()
  }
  return <div className="grid gap-2">
    {fields.map((f, i) => <div key={f.key} className="flex items-center gap-2 rounded-lg border border-line px-3 py-2">
      <div className="min-w-0 flex-1">
        <span className="text-sm font-medium text-ink">{f.label}{f.required && <span className="text-danger"> *</span>}</span>
        <span className="ml-2 text-xs text-ink-3">{typeLabel(f.type)}</span>
        {f.type === 'select' && <p className="truncate text-xs text-ink-3">{fieldOptions(f).join(' / ')}</p>}
      </div>
      <Button size="sm" onClick={() => { setEditing(i); setField({ ...EMPTY_FIELD, ...f, required: !!f.required, options: fieldOptions(f).join(', ') }) }}>Sửa</Button>
      <Button size="sm" variant="danger" aria-label={`Xóa trường ${f.label}`} onClick={() => onChange(fields.filter((_, j) => j !== i))}>✕</Button>
    </div>)}
    {editing === null ? <Button onClick={() => setEditing('new')}>+ Thêm trường dữ liệu</Button> : <div className="grid gap-3 rounded-lg border border-primary p-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label><span className={LABEL_SOFT}>Tên trường *</span><input className={INP} autoFocus value={field.label} onChange={(e) => setField({ ...field, label: e.target.value })} placeholder="VD: Tên tài khoản..."/></label>
        <label><span className={LABEL_SOFT}>Kiểu dữ liệu</span><Select wrapperClassName="w-full" className={INP} value={field.type} onChange={(e) => setField({ ...field, type: e.target.value as TbField['type'] })}>
          {FIELD_TYPES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </Select></label>
      </div>
      {field.type === 'select' && <label><span className={LABEL_SOFT}>Các lựa chọn (cách nhau bởi dấu phẩy)</span><input className={INP} value={field.options} onChange={(e) => setField({ ...field, options: e.target.value })} placeholder="TikTok, Facebook, YouTube..."/></label>}
      <label className="flex items-center gap-2 text-sm text-ink"><input type="checkbox" checked={field.required} onChange={(e) => setField({ ...field, required: e.target.checked })}/> Bắt buộc điền</label>
      <div className="flex gap-2"><Button className="flex-1" onClick={close}>Hủy</Button><Button className="flex-1" variant="primary" onClick={save}>{editing === 'new' ? 'Thêm trường' : 'Lưu'}</Button></div>
    </div>}
  </div>
}

const NEW_TYPE: TypePayload = { name: '', color: '#6366f1', icon: '📌', description: '', create_permission: 'all', require_approval: false, fields_schema: [] }

export function TypesModal({ group, canManage, onClose, onUpdated }: { group: TbGroup; canManage: boolean; onClose: () => void; onUpdated: () => void }) {
  const [types, setTypes] = useState<TbType[]>(group.types || [])
  const [editing, setEditing] = useState<TbType | 'new' | null>(null)
  const [tab, setTab] = useState<'basic' | 'permissions' | 'fields'>('basic')
  const [form, setForm] = useState<TypePayload>(NEW_TYPE)
  const [saving, setSaving] = useState(false)
  const [confirm, dialog] = useConfirm()
  const set = <K extends keyof TypePayload>(key: K, value: TypePayload[K]) => setForm((f) => ({ ...f, [key]: value }))
  const open = (type: TbType | 'new') => {
    setForm(type === 'new' ? NEW_TYPE : {
      name: type.name, color: type.color, icon: type.icon, description: type.description || '',
      create_permission: type.create_permission || 'all', require_approval: !!type.require_approval, fields_schema: parseSchema(type.fields_schema),
    })
    setTab('basic'); setEditing(type)
  }
  const save = async () => {
    if (!form.name.trim()) return toast('Tên phân loại là bắt buộc', 'danger')
    setSaving(true)
    try {
      const payload = { ...form, fields_schema: form.fields_schema.map((f) => ({ ...f, options: fieldOptions(f) })) }
      if (editing && editing !== 'new') {
        const result = await tb.updateType(group.id, editing.id, payload)
        setTypes((list) => list.map((t) => t.id === editing.id ? { ...result, task_count: t.task_count } : t))
        toast('Đã cập nhật')
      } else {
        const result = await tb.createType(group.id, payload)
        setTypes((list) => [...list, { ...result, task_count: 0 }])
        toast('Đã tạo phân loại')
      }
      setEditing(null); onUpdated()
    } catch (reason) { toast(errorText(reason), 'danger') }
    finally { setSaving(false) }
  }
  const remove = async (id: string) => {
    if (!(await confirm('Xóa phân loại này? Task thuộc phân loại này sẽ bị bỏ gắn.', { danger: true, confirmLabel: 'Xóa' }))) return
    try { await tb.deleteType(group.id, id); setTypes((list) => list.filter((t) => t.id !== id)); onUpdated(); toast('Đã xóa') }
    catch (reason) { toast(errorText(reason), 'danger') }
  }
  const title = editing === null ? 'Phân loại' : editing === 'new' ? 'Thêm phân loại' : 'Chỉnh sửa phân loại'
  return <Modal onClose={onClose} className="max-w-xl">
    <ModalHeader title={title} subtitle={group.name} onClose={onClose} leading={editing !== null && <Button size="sm" onClick={() => setEditing(null)} aria-label="Quay lại">‹</Button>}/>
    {editing === null ? <div className="grid min-h-0 gap-2 overflow-y-auto p-5">
      {types.length === 0 && <p className="py-6 text-center text-sm text-ink-3">Chưa có phân loại nào</p>}
      {types.map((t) => <div key={t.id} className="flex items-center gap-3 rounded-lg border border-line px-3 py-2">
        <div className="grid size-9 shrink-0 place-items-center rounded-lg" style={{ backgroundColor: `${t.color}20` }}><EmojiIcon value={t.icon} size={18} fallback="📌"/></div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-sm font-semibold text-ink">{t.name}</span>
            {!!t.require_approval && <span className="rounded-full bg-warning-transparent px-2 text-xs text-warning">Cần duyệt</span>}
            {t.create_permission === 'owner_only' && <span className="rounded-full bg-primary-transparent px-2 text-xs text-primary">Chỉ Owner</span>}
            {parseSchema(t.fields_schema).length > 0 && <span className="rounded-full bg-surface-2 px-2 text-xs text-ink-2">{parseSchema(t.fields_schema).length} trường</span>}
          </div>
          <p className="truncate text-xs text-ink-3">{t.task_count || 0} task{t.description ? ` · ${t.description}` : ''}</p>
        </div>
        {canManage && <><Button size="sm" onClick={() => open(t)}>Sửa</Button><Button size="sm" variant="danger" aria-label={`Xóa phân loại ${t.name}`} onClick={() => remove(t.id)}>✕</Button></>}
      </div>)}
      {canManage && <Button onClick={() => open('new')}>+ Thêm phân loại mới</Button>}
    </div> : <>
      <div className="flex shrink-0 gap-1 border-b border-line px-5">
        {([['basic', 'Cơ bản'], ['permissions', 'Phân quyền'], ['fields', `Trường dữ liệu${form.fields_schema.length ? ` (${form.fields_schema.length})` : ''}`]] as const).map(([key, label]) =>
          <button key={key} type="button" aria-pressed={tab === key} onClick={() => setTab(key)} className={cx('cursor-pointer border-b-2 px-3 py-2 text-sm font-medium', tab === key ? 'border-primary text-primary' : 'border-transparent text-ink-3 hover:text-ink')}>{label}</button>)}
      </div>
      <div className="grid min-h-0 gap-4 overflow-y-auto p-5">
        {tab === 'basic' && <>
          <Preview icon={form.icon} color={form.color} name={form.name || 'Tên loại...'} description={form.description || 'Mô tả...'}/>
          <div className="grid gap-3 sm:grid-cols-2">
            <label><span className={LABEL_SOFT}>Tên loại *</span><input className={INP} autoFocus value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="VD: Log Acc, Proxy..."/></label>
            <label><span className={LABEL_SOFT}>Mô tả</span><input className={INP} value={form.description} onChange={(e) => set('description', e.target.value)} placeholder="Tuỳ chọn..."/></label>
          </div>
          <div><span className={LABEL_SOFT}>Icon</span><IconPicker value={form.icon} onChange={(v) => set('icon', v)}/></div>
          <div><span className={LABEL_SOFT}>Màu</span><ColorPicker value={form.color} onChange={(v) => set('color', v)}/></div>
        </>}
        {tab === 'permissions' && <>
          <div className="grid gap-2">
            <p className="text-sm font-semibold text-ink">Ai có thể tạo task loại này?</p>
            {([['all', 'Tất cả thành viên', 'Mọi người trong nhóm đều có thể tạo'], ['owner_only', 'Chỉ Owner nhóm', 'Chỉ người có vai trò Owner mới tạo được']] as const).map(([value, label, hint]) =>
              <label key={value} className="flex cursor-pointer gap-2.5 rounded-lg border border-line p-3">
                <input type="radio" name="create_perm" checked={form.create_permission === value} onChange={() => set('create_permission', value)}/>
                <span><span className="block text-sm font-medium text-ink">{label}</span><span className="block text-xs text-ink-3">{hint}</span></span>
              </label>)}
          </div>
          <div className="grid gap-2">
            <p className="text-sm font-semibold text-ink">Luồng duyệt</p>
            <label className="flex cursor-pointer gap-2.5 rounded-lg border border-line p-3">
              <input type="checkbox" checked={form.require_approval} onChange={(e) => set('require_approval', e.target.checked)}/>
              <span><span className="block text-sm font-medium text-ink">Yêu cầu Owner duyệt trước khi hoàn thành</span><span className="block text-xs text-ink-3">Task xong chờ Owner duyệt.</span></span>
            </label>
          </div>
        </>}
        {tab === 'fields' && <>
          
          <FieldBuilder fields={form.fields_schema} onChange={(v) => set('fields_schema', v)}/>
        </>}
      </div>
      <div className="flex shrink-0 gap-2 border-t border-line p-4">
        <Button className="flex-1" onClick={() => setEditing(null)}>Hủy</Button>
        <Button className="flex-1" variant="primary" busy={saving} onClick={save}>{editing === 'new' ? 'Tạo phân loại' : 'Cập nhật'}</Button>
      </div>
    </>}
    {dialog}
  </Modal>
}
