// ADR-0145: Quản lý Task copied from work.mrecom.vn. Shapes follow work.mrecom's JSON (field names kept), ids are uuid
// strings and every user id is an ERP employee uuid (see the taskboard API contract).

import type { TodoStep } from './steps'

export type TbStatus = 'todo' | 'in_progress' | 'review' | 'done' | 'on_hold' | 'cancelled'
export type TbPriority = 'low' | 'normal' | 'high' | 'urgent'

export type TbPerson = {
  id: string
  full_name: string
  username?: string | null
  position?: string | null
  department_name?: string | null
  avatar?: string | null
}

export type TbAssignee = {
  user_id: string
  full_name?: string | null
  username?: string | null
  avatar?: string | null
  position?: string | null
  assigned_at?: string | null
}

export type TbField = {
  key: string
  label: string
  type: 'text' | 'textarea' | 'number' | 'select' | 'date' | 'url' | 'checkbox'
  required?: boolean
  options?: string[] | string
}

export type TbTask = {
  id: string
  title: string
  description?: string | null
  status: TbStatus
  priority: TbPriority
  due_date?: string | null
  created_by: string
  creator_name?: string | null
  creator_username?: string | null
  group_id?: string | null
  type_id?: string | null
  custom_fields?: Record<string, unknown> | null
  steps?: TodoStep[]
  completed_at?: string | null
  created_at: string
  updated_at?: string | null
  comment_count?: number
  attachment_count?: number
  /** In review and this person is the one to approve it. */
  awaits_me?: boolean
  assignees?: TbAssignee[]
  is_creator?: boolean
  is_assignee?: boolean
  type_name?: string | null
  type_color?: string | null
  type_icon?: string | null
  type_fields_schema?: TbField[] | string | null
  type_require_approval?: boolean | number | null
}

export type TbAttachment = {
  id: string
  kind?: 'file' | 'doc' | 'link'
  original_name: string
  file_size?: number | null
  mime_type?: string | null
  url: string
  uploaded_by?: string | null
  uploader_name?: string | null
  uploaded_at?: string | null
}

export type TbComment = {
  id: string
  user_id: string
  content: string
  created_at: string
  full_name?: string | null
  username?: string | null
  avatar?: string | null
}

export type TbTaskDetail = TbTask & {
  group_name?: string | null
  group_icon?: string | null
  group_color?: string | null
  group_my_role?: 'owner' | 'member' | null
  is_subscribed?: boolean
  attachments?: TbAttachment[]
  comments?: TbComment[]
}

export type TbMember = {
  user_id: string
  role: 'owner' | 'member'
  full_name?: string | null
  username?: string | null
  avatar?: string | null
  employee_code?: string | null
  department_name?: string | null
}

export type TbType = {
  id: string
  group_id?: string
  name: string
  color: string
  icon: string
  description?: string | null
  fields_schema?: TbField[] | string | null
  create_permission?: 'all' | 'owner_only'
  require_approval?: boolean | number
  task_count?: number
}

export type TbGroup = {
  id: string
  name: string
  description?: string | null
  icon: string
  color: string
  category?: 'personal' | 'work' | null
  created_by?: string
  creator_name?: string | null
  member_count?: number
  type_count?: number
  task_count?: number
  my_role?: 'owner' | 'member' | 'admin' | null
  members?: TbMember[]
  types?: TbType[]
}
