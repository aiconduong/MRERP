// Port of people_domain/services.py
import { randomUUID } from 'node:crypto'
import { atomic, currentDb, localDate, now, permissionDenied, validationError } from '@mrerp/core'
import type { RequestUser } from '@mrerp/core'
import { acting_admin } from '../identity_domain/view_as.js'
import { ASSIGN_SENSITIVE_ROLE, PROMOTE_ANY_EMPLOYEE, STAFF_GROUP, VIEW_HR_DETAIL } from './capabilities.js'
import { account_username, normalize_employee_code, py_strip } from './employee_codes.js'
import { people_settings, provision_account } from './identity_adapter.js'
import {
  type AuditEvent, EMPLOYEE_MAX_LENGTH, type Employee, Employee_EmploymentStatus, Employee_Rank, type Team, type UserLike,
  employee_profile, require_employee_profile, user_id_of,
} from './models.js'

/** Test seams for unittest.mock.patch of module attributes (patch("people_domain.services.provision_account")). */
export const _deps = { provision_account }

// ---------------------------------------------------------------- audit target (target.__class__.__name__, target.pk)

/** [ClassName, primary key column, columns] of every ERP model (from schema/erp.sql), to name a plain row like Django. */
const MODELS: [string, string, string][] = [
  ['ApprovalPosition', 'uuid', 'created_at,updated_at,uuid,position,employee_id'],
  ['ResourceType', 'uuid', 'created_at,updated_at,uuid,code,name,is_active,sort'],
  ['PurchaseCategory', 'uuid', 'created_at,updated_at,uuid,name,is_active,sort,buyer_id'],
  ['CeoDelegation', 'uuid', 'created_at,updated_at,uuid,day,revoked_at,created_by_id,delegate_id'],
  ['OfficialRequest', 'uuid', 'created_at,updated_at,uuid,number,kind,group,quantity,amount,due_date,level,content,status,current_step,furthest_step,round,rejected_step,sent_at,step_started_at,rejected_at,paused_minutes,closed_at,version,requester_id,requester_team_id,resource_type_id,parent_id,voucher_no,category_id,chosen_quote_id'],
  ['RequestFile', 'uuid', 'created_at,updated_at,uuid,round,original_name,storage_key,content_type,size,request_id,uploaded_by_id'],
  ['RequestQuote', 'uuid', 'created_at,updated_at,uuid,vendor,description,price,created_by_id,file_id,request_id'],
  ['RequestDecision', 'uuid', 'uuid,round,step,action,via,delegation_day,note,created_at,actor_id,actor_user_id,request_id'],
  ['RequestStandIn', 'id', 'id,key,created_at,employee_id,request_id'],
  ['Notification', 'uuid', 'uuid,kind,title,body,target_type,target_uuid,deduplication_key,read_at,created_at,recipient_id'],
  ['DocumentFolder', 'uuid', 'created_at,updated_at,uuid,name,version'],
  ['Document', 'uuid', 'created_at,updated_at,uuid,title,description,category,scope,archived_at,archived_by_id,owner_id,external_url,folder_id'],
  ['DocumentVersion', 'uuid', 'created_at,updated_at,uuid,number,note,document_id,uploaded_by_id,uploaded_by_name_snapshot'],
  ['DocumentFile', 'uuid', 'created_at,updated_at,uuid,original_name,storage_key,content_type,size,version_id'],
  ['Post', 'uuid', 'created_at,updated_at,uuid,content,company_scope,is_official,deleted_at,deletion_mode,author_id,deleted_by_id,shared_from_id,edited_at,pinned_at,pinned_by_id'],
  ['PostAttachment', 'uuid', 'created_at,updated_at,uuid,original_name,storage_key,content_type,size,deleted_at,post_id'],
  ['Comment', 'uuid', 'created_at,updated_at,uuid,content,deleted_at,deletion_mode,author_id,deleted_by_id,parent_id,post_id'],
  ['PostReaction', 'uuid', 'created_at,updated_at,uuid,kind,actor_id,post_id'],
  ['CommentReaction', 'uuid', 'created_at,updated_at,uuid,kind,actor_id,comment_id'],
  ['IdentityLink', 'id', 'id,issuer,subject,sync_state,desired_active,user_id'],
  ['IdentitySession', 'id', 'id,sid,tokens,created_at,last_seen,revoked,user_id'],
  ['AccountOperation', 'id', 'id,action,status,error,created_at,updated_at,actor_id,employee_id,sequence'],
  ['LogoutReceipt', 'id', 'id,jti,created_at'],
  ['LeaveRequest', 'uuid', 'created_at,updated_at,uuid,start_date,end_date,reason,status,review_note,reviewed_at,version,requester_id,requester_team_id,reviewer_id,end_period,start_period,assigned_approver_id'],
  ['PublicHoliday', 'uuid', 'created_at,updated_at,uuid,date,name,source,is_active'],
  ['AttendanceAdjustment', 'uuid', 'created_at,updated_at,uuid,month,days,reason,adjusted_by_id,employee_id'],
  ['AttendanceImport', 'uuid', 'created_at,updated_at,uuid,filename,sha256,month,source,baseline,mappings,committed_at,replaced_count,imported_by_id'],
  ['AttendanceEmployeeMapping', 'id', 'id,created_at,updated_at,source_code,employee_id'],
  ['AttendanceRecord', 'uuid', 'created_at,updated_at,uuid,date,data,version,batch_id,employee_id'],
  ['TeamAttendanceBoard', 'uuid', 'created_at,updated_at,uuid,month,version,team_id,period'],
  ['TeamAttendancePublication', 'uuid', 'created_at,updated_at,uuid,title,note,filename,storage_key,content_type,size,preview,published_at,baseline_version,version,board_id,created_by_id,attendance_import_id,file_deleted_at'],
  ['Department', 'uuid', 'created_at,updated_at,uuid,code,name,is_active'],
  ['Team', 'uuid', 'created_at,updated_at,uuid,code,name,is_active,department_id,ads_unit_split'],
  ['Employee', 'uuid', 'created_at,updated_at,uuid,employee_code,display_name,national_id,date_of_birth,address,job_title,rank,employment_status,version,department_id,identity_user_id,team_id,joined_on,market,ads_code'],
  ['TeamLeadership', 'uuid', 'created_at,updated_at,uuid,leader_id,team_id'],
  ['EmploymentTransition', 'uuid', 'uuid,from_status,to_status,note,effective_at,actor_id,employee_id'],
  ['TeamMembershipHistory', 'uuid', 'uuid,effective_at,actor_id,employee_id,from_team_id,to_team_id'],
  ['EmployeeAccountState', 'id', 'id,must_change_password,revoked_group_names,previous_active_status,updated_at,employee_id'],
  ['AuditEvent', 'uuid', 'uuid,action,target_type,target_uuid,changes,correlation_id,created_at,actor_id'],
  ['AccountHandover', 'uuid', 'uuid,username,ended_on,joined_on,note,created_at,actor_id,previous_employee_id,successor_id'],
  ['CRMAccessGrant', 'id', 'id,created_at,updated_at,role,version,employee_id'],
  ['MonthlyMilestone', 'uuid', 'created_at,updated_at,uuid,month,target,status,note,reason,version,history,approver_id,employee_id,team_id'],
  ['PerformanceReview', 'uuid', 'created_at,updated_at,uuid,month,status,total_score,leader_comment,employee_feedback,finalized_at,acknowledged_at,version,employee_id,leader_id,team_id'],
  ['PerformanceKPI', 'uuid', 'uuid,position,title,description,weight,completion,comment,review_id'],
  ['PerformanceReviewRevision', 'uuid', 'uuid,event,reason,snapshot,created_at,actor_id,review_id'],
  ['NotificationPreference', 'id', 'id,social_notifications_enabled,updated_at,employee_id'],
  ['RecruitmentJDContent', 'id', 'id,created_at,updated_at,source_url,content,document_id'],
  ['HiringRequest', 'uuid', 'created_at,updated_at,uuid,title,headcount,justification,status,review_note,reviewed_at,requester_id,reviewer_id,team_id,benefits,deadline,description,employment_type,location,requirements,utilization_plan,jd_document_id,jd_url'],
  ['JobOpening', 'uuid', 'created_at,updated_at,uuid,title,status,hiring_request_id,team_id,closed_at,published_at,slug'],
  ['Candidate', 'uuid', 'created_at,updated_at,uuid,full_name,email,phone,source,anonymized_at'],
  ['Application', 'uuid', 'created_at,updated_at,uuid,stage,retention_until,version,candidate_id,converted_employee_id,created_by_id,opening_id,consent_at,introduction,interview_at,interviewer_name,recruiter_note'],
  ['ApplicationTransition', 'uuid', 'uuid,from_stage,to_stage,note,created_at,actor_id,application_id'],
  ['CandidateAttachment', 'uuid', 'created_at,updated_at,uuid,original_name,storage_key,content_type,size,application_id,uploaded_by_id'],
  ['Recognition', 'uuid', 'created_at,updated_at,uuid,category,message,moderated_at,moderated_by_id,sender_id'],
  ['StarLedgerEntry', 'uuid', 'uuid,amount,entry_type,reason,idempotency_key,created_at,actor_id,employee_id,allowance_id'],
  ['TeamStarAllowance', 'id', 'id,month,limit,team_id'],
  ['RankingSyncState', 'id', 'id,cursor,lease_until,error'],
  ['RankingSnapshot', 'id', 'id,month,generation,ads_generation,test_generation,ads_data,test_data,ads_updated_at,test_updated_at,ads_failed,test_failed,ads_attempts,test_attempts,ads_retry_at,test_retry_at'],
  ['RewardGift', 'uuid', 'created_at,updated_at,uuid,title,description,category,cost,stock,active'],
  ['RewardRedemption', 'uuid', 'created_at,updated_at,uuid,gift_title,cost,status,request_key,note,employee_id,gift_id,processed_by_id'],
  ['Goal', 'uuid', 'created_at,updated_at,uuid,title,description,scope,period,starts_on,ends_on,is_active,created_by_id,team_id'],
  ['Recurrence', 'uuid', 'created_at,updated_at,uuid,title,description,frequency,interval,start_at,next_occurrence_at,anchor_day,deadline_offset_minutes,end_date,status,assignee_id,creator_id,goal_id,team_id'],
  ['Task', 'uuid', 'created_at,updated_at,uuid,title,description,due_at,progress,status,review_note,accepted_at,scheduled_for,version,accepted_by_id,assignee_id,creator_id,goal_id,recurrence_id,team_id'],
  ['TaskAttachment', 'uuid', 'created_at,updated_at,uuid,kind,original_name,storage_key,content_type,size,deleted_at,task_id,uploaded_by_id'],
  ['User', 'id', 'id,password,last_login,is_superuser,username,first_name,last_name,email,is_staff,is_active,date_joined'],
  ['Group', 'id', 'id,name'],
]
const MODEL_COLUMNS = MODELS.map(([name, pk, cols]) => ({ name, pk, cols: cols.split(',') }))

/**
 * An audit target: a model row, optionally tagged with its Django class name (`__class__`, `_model` or
 * `target_type`). Untagged rows are named by matching their columns against the ERP schema (the model whose
 * columns are all present, preferring the one with the most columns).
 */
export type AuditTarget = Record<string, any>

export function model_of(target: AuditTarget): { name: string; pk: unknown } {
  const tag = target.__class__ ?? target._model ?? target.target_type
  const ctor = target.constructor?.name
  let name: string | undefined = typeof tag === 'string' ? tag : ctor && ctor !== 'Object' ? ctor : undefined
  let pkCol: string | undefined
  if (!name) {
    const keys = new Set(Object.keys(target))
    let best: (typeof MODEL_COLUMNS)[number] | undefined
    for (const m of MODEL_COLUMNS) if (m.cols.every(c => keys.has(c)) && (!best || m.cols.length > best.cols.length)) best = m
    if (!best) throw new Error('audit(): cannot tell the model of the target; pass target_type.')
    name = best.name; pkCol = best.pk
  }
  pkCol ??= MODEL_COLUMNS.find(m => m.name === name)?.pk
  const pk = target.pk ?? (pkCol ? target[pkCol] : undefined) ?? target.uuid ?? target.id
  return { name, pk }
}

/** str(value) of a primary key (UUID text or int). */
const pkStr = (pk: unknown) => (pk === null || pk === undefined ? 'None' : String(pk))

export async function audit(o: { actor: UserLike; action: string; target: AuditTarget; changes?: Record<string, unknown> | null; target_type?: string }): Promise<AuditEvent> {
  const changes: Record<string, unknown> = { ...(o.changes ?? {}) }
  // ADR-0101: an Admin using ERP as someone else is named on every audit line written meanwhile.
  const admin = acting_admin()
  if (admin && !('acting_admin' in changes)) changes.acting_admin = admin
  const model = model_of(o.target)
  const r = await currentDb().query<AuditEvent>(
    `INSERT INTO people_domain_auditevent (uuid, actor_id, action, target_type, target_uuid, changes, correlation_id, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
    [randomUUID(), user_id_of(o.actor), o.action, o.target_type ?? model.name, pkStr(model.pk), JSON.stringify(changes), randomUUID(), now()])
  return r.rows[0]
}

// ---------------------------------------------------------------- helpers

/** Postgres IntegrityError (class 23: unique, foreign key, check, not null). */
export const isIntegrityError = (e: unknown): boolean => typeof (e as any)?.code === 'string' && (e as any).code.startsWith('23')

async function lockEmployee(pk: string): Promise<Employee> {
  const r = await currentDb().query<Employee>('SELECT * FROM people_domain_employee WHERE uuid = $1 FOR UPDATE', [pk])
  if (!r.rows[0]) throw new Error('Employee matching query does not exist.')
  return r.rows[0]
}

/** Employee.objects.create(**fields) with the model defaults. */
export async function create_employee(fields: Partial<Employee> & { employee_code: string }): Promise<Employee> {
  const at = now()
  const row: Employee = {
    created_at: at as any, updated_at: at as any, uuid: randomUUID(),
    identity_user_id: null, display_name: '', national_id: null, date_of_birth: null, joined_on: null, address: '', job_title: '', second_job_title: '',
    market: '', ads_code: '', department_id: null, team_id: null, rank: 'staff', employment_status: 'probation', version: 1, org_block: '', cv_url: '', hire_source: '',
    phone: '', email: '', bank_name: '', bank_account: '', bank_qr_storage_key: '', bank_qr_content_type: '', profile_confirmed_at: null, profile_approved_at: null, profile_approved_by_id: null, profile_return_note: '', ...fields,
  }
  const cols = ['created_at', 'updated_at', 'uuid', 'employee_code', 'display_name', 'national_id', 'date_of_birth', 'address', 'job_title',
    'rank', 'employment_status', 'version', 'department_id', 'identity_user_id', 'team_id', 'joined_on', 'market', 'ads_code', 'cv_url', 'hire_source'] as const
  const r = await currentDb().query<Employee>(
    `INSERT INTO people_domain_employee (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`,
    cols.map(c => (row as any)[c]))
  return r.rows[0]
}

/** Group.objects.get_or_create(name=...) -> id */
export async function group_id(name: string): Promise<number> {
  const db = currentDb()
  const found = await db.query<{ id: number }>('SELECT id FROM auth_group WHERE name = $1', [name])
  if (found.rows[0]) return found.rows[0].id
  return (await db.query<{ id: number }>('INSERT INTO auth_group (name) VALUES ($1) RETURNING id', [name])).rows[0].id
}

/** user.groups.add(group) */
export async function add_user_group(userId: number, groupId: number): Promise<void> {
  await currentDb().query(
    `INSERT INTO auth_user_groups (user_id, group_id) SELECT $1, $2
     WHERE NOT EXISTS (SELECT 1 FROM auth_user_groups WHERE user_id = $1 AND group_id = $2)`, [userId, groupId])
}

const hasPerm = (user: UserLike, perm: string) => !!user && typeof user === 'object' && typeof (user as any).hasPerm === 'function' && (user as any).hasPerm(perm)

/** Employee.full_clean(): Django ValidationError is not handled by DRF, so a failure is a server error (500). */
async function full_clean(e: Employee): Promise<void> {
  const problems: string[] = []
  for (const [field, max] of Object.entries(EMPLOYEE_MAX_LENGTH)) {
    const v = (e as any)[field]
    if (typeof v === 'string' && [...v].length > max) problems.push(field)
  }
  if (!e.employee_code) problems.push('employee_code')
  if (!(e.rank in Employee_Rank)) problems.push('rank')
  if (!(e.employment_status in Employee_EmploymentStatus)) problems.push('employment_status')
  const db = currentDb()
  if (e.national_id !== null && (await db.query('SELECT 1 FROM people_domain_employee WHERE national_id = $1 AND uuid <> $2', [e.national_id, e.uuid])).rows.length) problems.push('national_id')
  if ((await db.query('SELECT 1 FROM people_domain_employee WHERE lower(employee_code) = lower($1) AND uuid <> $2', [e.employee_code, e.uuid])).rows.length) problems.push('unique_employee_code_case_insensitive')
  if (e.ads_code !== '' && (await db.query('SELECT 1 FROM people_domain_employee WHERE team_id IS NOT DISTINCT FROM $1 AND ads_code = $2 AND uuid <> $3', [e.team_id, e.ads_code, e.uuid])).rows.length) problems.push('unique_ads_code_per_team')
  if (problems.length) throw new Error(`Employee.full_clean() failed: ${problems.join(', ')}`)
}

// ---------------------------------------------------------------- services

/** ADR-0155: what HR may fill in when adding someone, besides the code. */
export interface NewEmployeeDetails { display_name?: string; joined_on?: string | null; cv_url?: string; hire_source?: string; employment_status?: string }

export async function create_probation_employee(o: { actor: UserLike; employee_code: string; create_account?: boolean; username?: string } & NewEmployeeDetails): Promise<[Employee, string | null]> {
  const create_account = o.create_account ?? true
  const employee_code = normalize_employee_code(o.employee_code)
  const username = create_account ? account_username(employee_code, o.username ?? '') : ''
  if (people_settings().IDENTITY_MODE === 'oidc' && create_account) {
    const { provision_employee_account } = await import('./account_services.js' as string) as any
    const [employee] = await create_probation_employee({ ...o, employee_code, create_account: false })
    return provision_employee_account({ actor: o.actor, employee, username })
  }
  const details = {
    display_name: o.display_name ?? '', joined_on: o.joined_on ?? null, cv_url: o.cv_url ?? '', hire_source: o.hire_source ?? '',
    employment_status: o.employment_status || 'probation',
  }
  return atomic(async () => {
    let employee: Employee
    try {
      employee = await atomic(() => create_employee({ employee_code, ...details }))
    } catch (e) {
      if (isIntegrityError(e)) throw validationError({ employee_code: 'Mã nhân sự đã tồn tại.' })
      throw e
    }
    let temporary_password: string | null = null
    if (create_account) {
      const [identity_user, password] = await _deps.provision_account({ employee, username })
      temporary_password = password
      employee = (await currentDb().query<Employee>(
        'UPDATE people_domain_employee SET identity_user_id = $1, updated_at = $2 WHERE uuid = $3 RETURNING *',
        [identity_user ? identity_user.id : null, now(), employee.uuid])).rows[0]
      if (identity_user) {
        await add_user_group(identity_user.id, await group_id(STAFF_GROUP))
        // ADR-0161: once the matrix is adopted the account gets its role groups instead of "People Staff".
        await (await import('./roles.js')).sync_role_groups(employee)
        await audit({ actor: o.actor, action: 'people.account.provisioned', target: employee, changes: { username, temporary_password: 'returned_once' } })
      }
    }
    await audit({ actor: o.actor, action: 'people.employee.created', target: employee, changes: { employment_status: details.employment_status, account_created: create_account, joined_on: details.joined_on, hire_source: details.hire_source, cv_url: details.cv_url !== '' } })
    return [employee, temporary_password] as [Employee, string | null]
  })
}

export async function update_employee_details(o: { actor: UserLike; employee: Employee; validated_data: Record<string, any> }): Promise<Employee> {
  try {
    return await _update_employee_details(o)
  } catch (e) {
    if (isIntegrityError(e)) throw validationError({ detail: 'Mã nhân sự, mã chấm công hoặc tên đăng nhập đã tồn tại. Hãy tải lại.' })
    throw e
  }
}

// mock_identity.views.DEBUG_PERSONAS / DEBUG_PERSONA_GROUP
const DEBUG_PERSONA_USERNAMES = new Set(['ceo.demo', 'hr.demo', 'theanh', 'datnt', 'linhtx'])
const DEBUG_PERSONA_GROUP = 'Local Debug Personas'

/** Python str.isspace() or a control character below 32. */
const badAttendanceChar = (c: string) => /[\s\x1c-\x1f\x85]/u.test(c) || c.charCodeAt(0) < 32

/** What a person may change on their own profile (18/12/2026: contact and bank details added). */
export const SELF_EDIT_FIELDS = ['display_name', 'date_of_birth', 'address', 'phone', 'email', 'bank_name', 'bank_account']

export async function _update_employee_details(o: { actor: UserLike; employee: Employee; validated_data: Record<string, any> }): Promise<Employee> {
  const { actor } = o
  const validated_data: Record<string, any> = o.validated_data
  const expected_version = validated_data.expected_version
  delete validated_data.expected_version
  return atomic(async () => {
    const db = currentDb()
    const locked = await lockEmployee(o.employee.uuid)
    if (locked.version !== expected_version) throw validationError({ version: 'Hồ sơ đã thay đổi. Hãy tải lại trước khi lưu.' })
    if ('job_title' in validated_data && validated_data.job_title !== locked.job_title) {
      const { job_title_options } = await import('./job_titles.js')
      if (validated_data.job_title && !(await job_title_options(locked)).includes(validated_data.job_title)) {
        throw validationError({ job_title: 'Leader và CEO không có vị trí; người khác chọn vị trí phù hợp với Team.' })
      }
    }
    {
      // ADR-0168: Ads + Test. A new first title that breaks the pair drops the second one unless it is sent along.
      const { job_title_options, valid_pair } = await import('./job_titles.js')
      const first = validated_data.job_title ?? locked.job_title
      const second = validated_data.second_job_title ?? locked.second_job_title
      if (second && (first !== locked.job_title || second !== locked.second_job_title)) {
        if (!valid_pair(first, second)) {
          if (validated_data.second_job_title) throw validationError({ second_job_title: 'Hai vị trí chỉ gồm một vị trí Ads và Test.' })
          validated_data.second_job_title = ''
        } else if (second !== locked.second_job_title && !(await job_title_options(locked)).includes(second)) {
          throw validationError({ second_job_title: 'Leader, CEO và Team BackOffice không có vị trí thứ hai.' })
        }
      }
    }
    const { can_edit_employee, is_full_editor, LEADER_EDIT_FIELDS } = await import('./access.js')
    const own = await employee_profile(actor)
    const keys = Object.keys(validated_data)
    const self_service = own !== null && own.uuid === locked.uuid && keys.every(k => SELF_EDIT_FIELDS.includes(k))
    if (self_service) {
      // Own profile: the self serializer already limits the fields.
    } else if (!(await can_edit_employee(actor as any, locked))) {
      throw permissionDenied('Bạn không có quyền sửa hồ sơ nhân sự này.')
    }
    if (!self_service && !is_full_editor(actor as any)) {
      if (keys.some(k => !LEADER_EDIT_FIELDS.has(k))) throw permissionDenied('Leader chỉ sửa họ tên, vị trí, thị trường, mã Ads và cấp bậc.')
    }
    if (validated_data.ads_code && validated_data.ads_code !== locked.ads_code) {
      // ADR-0121: one person per code inside a Team, people who left included (codes are never reissued).
      const { ads_code_holder, ads_code_taken, extra_teams_of } = await import('./extra_teams.js')
      const other = await ads_code_holder([locked.team_id, ...(await extra_teams_of(locked.uuid)).map(x => x.team)], validated_data.ads_code, locked.uuid)
      if (other) throw validationError({ ads_code: ads_code_taken(other) })
    }
    const roles = await import('./roles.js')
    const adopted = await roles.roles_adopted()
    if ('rank' in validated_data && validated_data.rank !== locked.rank) {
      // Before ADR-0161: Staff <-> Trưởng nhóm here; Leader/CEO ranks follow the access bundle in Admin Panel.
      // After the matrix is adopted any rank is set here, guarded by the sensitive-role check below.
      if (!adopted && [validated_data.rank, locked.rank].some(r => r !== 'staff' && r !== 'captain')) {
        throw validationError({ rank: 'Chỉ đổi giữa Staff và Trưởng nhóm; Leader/CEO đổi trong Admin Panel.' })
      }
    }
    if ('market' in validated_data && validated_data.market !== locked.market) {
      const { market_options } = await import('./markets.js')
      if (validated_data.market && !(await market_options(locked)).includes(validated_data.market)) {
        throw validationError({ market: 'CEO và Team BackOffice không chọn thị trường; còn lại chọn Philippines, Thái Lan hoặc Malaysia.' })
      }
    }
    if ('joined_on' in validated_data) {
      if (!hasPerm(actor, 'people_domain.change_employee')) throw permissionDenied('Chỉ HR/CEO được sửa ngày gia nhập.')
      const joined_on = validated_data.joined_on ?? null
      if (joined_on !== locked.joined_on) {
        const handover = await db.query('SELECT 1 FROM people_domain_accounthandover WHERE previous_employee_id = $1 OR successor_id = $1 LIMIT 1', [locked.uuid])
        if (handover.rows.length) throw validationError({ joined_on: 'Ngày gia nhập đã chốt trong bàn giao không thể sửa.' })
        if (joined_on && joined_on > localDate(now())) throw validationError({ joined_on: 'Ngày gia nhập không ở tương lai.' })
      }
    }
    if ('employee_code' in validated_data && validated_data.employee_code !== locked.employee_code) {
      if (!hasPerm(actor, 'people_domain.change_employee')) throw permissionDenied('Chỉ người có quyền quản lý nhân sự được chỉnh mã nhân sự.')
      const code = normalize_employee_code(validated_data.employee_code)
      validated_data.employee_code = code
      if ((await db.query('SELECT 1 FROM people_domain_employee WHERE UPPER(employee_code::text) = UPPER($1) AND uuid <> $2 LIMIT 1', [code, locked.uuid])).rows.length) {
        throw validationError({ employee_code: 'Mã nhân sự đã tồn tại.' })
      }
      const handover = await db.query('SELECT 1 FROM people_domain_accounthandover WHERE previous_employee_id = $1 OR successor_id = $1 LIMIT 1', [locked.uuid])
      if (locked.identity_user_id && !handover.rows.length) {
        const { require_mock_adapter } = await import('./identity_adapter.js')
        // OIDC needs a provider-coordinated rename. Never change only the local username.
        require_mock_adapter()
        const user = (await db.query<{ id: number; username: string }>('SELECT id, username FROM auth_user WHERE id = $1 FOR UPDATE', [locked.identity_user_id])).rows[0]
        if ((await db.query('SELECT 1 FROM auth_user WHERE UPPER(username::text) = UPPER($1) AND id <> $2 LIMIT 1', [code, user.id])).rows.length) {
          throw validationError({ employee_code: 'Tên đăng nhập tương ứng đã tồn tại.' })
        }
        if (DEBUG_PERSONA_USERNAMES.has(user.username)) await add_user_group(user.id, await group_id(DEBUG_PERSONA_GROUP))
        await db.query('UPDATE auth_user SET username = $1 WHERE id = $2', [code, user.id])
      }
    }
    const changed: Record<string, unknown> = {}
    if ('attendance_code' in validated_data) {
      const { can_view_attendance_code } = await import('./attendance_access.js')
      if (!(await can_view_attendance_code(actor as any)) || !hasPerm(actor, 'people_domain.change_employee')) {
        throw permissionDenied('Bạn không có quyền sửa mã chấm công.')
      }
      const code = py_strip(String(validated_data.attendance_code))
      delete validated_data.attendance_code
      if ([...code].length > 64 || [...code].some(badAttendanceChar)) {
        throw validationError({ attendance_code: 'Mã chấm công không được chứa khoảng trắng.' })
      }
      const link = (await db.query<{ id: number; source_code: string }>(
        'SELECT id, source_code FROM leave_domain_attendanceemployeemapping WHERE employee_id = $1 ORDER BY id LIMIT 1', [locked.uuid])).rows[0]
      const old_code = link ? link.source_code : ''
      if (code !== old_code) {
        if (code && (await db.query('SELECT 1 FROM leave_domain_attendanceemployeemapping WHERE source_code = $1 AND employee_id <> $2 LIMIT 1', [code, locked.uuid])).rows.length) {
          throw validationError({ attendance_code: 'Mã chấm công đã thuộc nhân sự khác.' })
        }
        if (!code) await db.query('DELETE FROM leave_domain_attendanceemployeemapping WHERE employee_id = $1', [locked.uuid])
        else if (link) await db.query('UPDATE leave_domain_attendanceemployeemapping SET source_code = $1, updated_at = $2 WHERE id = $3', [code, now(), link.id])
        else await db.query('INSERT INTO leave_domain_attendanceemployeemapping (created_at, updated_at, source_code, employee_id) VALUES ($1, $1, $2, $3)', [now(), code, locked.uuid])
        changed.attendance_code = { from: old_code, to: code }
      }
    }
    const next: Employee = { ...locked }
    for (const [field, value] of Object.entries(validated_data)) {
      const old_value = (locked as any)[field]
      if (old_value !== value) {
        ;(next as any)[field] = value
        if (['national_id', 'date_of_birth', 'address', 'joined_on', 'cv_url', 'phone', 'email', 'bank_name', 'bank_account'].includes(field)) changed[field] = { changed: true }
        else changed[field] = { from: old_value, to: value }
      }
    }
    const roleChange = adopted && ('rank' in changed || 'job_title' in changed || 'second_job_title' in changed)
    if (roleChange) {
      // ADR-0161 (user 16/12/2026: "CEO, Quản trị và HR"): a rank or job title carries rights now.
      await roles.assert_may_give_roles(actor, locked, next)
    }
    if (Object.keys(changed).length) {
      next.version = locked.version + 1
      await full_clean(next)
      const fields = [...Object.keys(validated_data), 'version']
      const sets = fields.map((f, i) => `${f} = $${i + 1}`)
      const saved = (await db.query<Employee>(
        `UPDATE people_domain_employee SET ${sets.join(', ')}, updated_at = $${fields.length + 1} WHERE uuid = $${fields.length + 2} RETURNING *`,
        [...fields.map(f => (next as any)[f]), now(), locked.uuid])).rows[0]
      await audit({ actor, action: 'people.employee.updated', target: saved, changes: changed })
      if (roleChange) {
        await roles.sync_role_groups(saved)
        // Demoting the last person who manages access would lock the company out: roll the edit back.
        await (await import('./matrix_services.js')).ensure_someone_manages()
      }
      if ('job_title' in changed || 'second_job_title' in changed) {
        await db.query('UPDATE rewards_domain_rankingsnapshot SET ads_generation = 0, ads_retry_at = NULL, ads_attempts = 0')
      }
      return saved
    }
    return locked
  })
}

export async function promote_employee(o: { actor: UserLike; target: Employee; note: string }): Promise<Employee> {
  const { actor, target, note } = o
  const actor_employee = await require_employee_profile(actor)
  const has_company_promotion_scope = hasPerm(actor, PROMOTE_ANY_EMPLOYEE)
  const manages_target_team = !!target.team_id && (await currentDb().query(
    'SELECT 1 FROM people_domain_teamleadership WHERE team_id = $1 AND leader_id = $2 LIMIT 1', [target.team_id, actor_employee.uuid])).rows.length > 0
  if (!has_company_promotion_scope && !manages_target_team) throw permissionDenied('Leader chỉ được xác nhận nhân sự trong Team mình lãnh đạo.')
  if (target.employment_status !== 'probation') throw validationError({ employment_status: 'Chỉ có thể chuyển từ Thử việc sang Chính thức.' })
  if (!py_strip(note)) throw validationError({ note: 'Ghi chú là bắt buộc.' })
  return atomic(async () => {
    const db = currentDb()
    const locked = await lockEmployee(target.uuid)
    if (locked.employment_status !== 'probation') throw validationError({ employment_status: 'Trạng thái đã thay đổi.' })
    const previous = locked.employment_status
    const saved = (await db.query<Employee>(
      `UPDATE people_domain_employee SET employment_status = 'official', version = $1, updated_at = $2 WHERE uuid = $3 RETURNING *`,
      [locked.version + 1, now(), locked.uuid])).rows[0]
    await db.query(
      `INSERT INTO people_domain_employmenttransition (uuid, from_status, to_status, note, effective_at, actor_id, employee_id)
       VALUES ($1, $2, 'official', $3, $4, $5, $6)`, [randomUUID(), previous, py_strip(note), now(), user_id_of(actor), locked.uuid])
    await audit({ actor, action: 'people.employee.promoted', target: saved, changes: { from: previous, to: 'official', note: 'provided' } })
    return saved
  })
}

export async function assign_team(o: { actor: UserLike; employee: Employee; team: Team | null }): Promise<Employee> {
  const { actor, employee, team } = o
  const actor_employee = await require_employee_profile(actor)
  if (employee.uuid === actor_employee.uuid) throw permissionDenied('Không được tự thay đổi quan hệ Team của chính mình.')
  return atomic(async () => {
    const db = currentDb()
    const locked = await lockEmployee(employee.uuid)
    const old_team = locked.team_id ? String(locked.team_id) : null
    // Security review 18/12/2026: without company scope (HR/CEO) nobody moves a CEO, Leader, HR or the admin login;
    // a Leader pulled them into their own Team and then reset the password.
    if (!hasPerm(actor, VIEW_HR_DETAIL)) {
      const { is_protected_person } = await import('./account_services.js')
      if (await is_protected_person(locked)) throw permissionDenied('Chỉ HR/CEO được chuyển Team của người này.')
      // Permission audit 18/12/2026: ordinary staff of another Team too, else pull them in and reset their password.
      if (locked.team_id && !(await db.query('SELECT 1 FROM people_domain_teamleadership WHERE team_id = $1 AND leader_id = $2 LIMIT 1',
        [locked.team_id, actor_employee.uuid])).rows.length) {
        throw permissionDenied('Leader chỉ chuyển được người chưa có Team hoặc thuộc Team mình. Hãy nhờ HCNS.')
      }
    }
    const { ads_code_holder, ads_code_taken, extra_teams_of, replace_extra_teams } = await import('./extra_teams.js')
    const holder = team && String(team.uuid) !== old_team ? await ads_code_holder([team.uuid], locked.ads_code, locked.uuid) : null
    if (holder) throw validationError({ team_uuid: ads_code_taken(holder) })
    const saved = (await db.query<Employee>(
      'UPDATE people_domain_employee SET team_id = $1, department_id = NULL, version = $2, updated_at = $3 WHERE uuid = $4 RETURNING *',
      [team ? team.uuid : null, locked.version + 1, now(), locked.uuid])).rows[0]
    await db.query(
      `INSERT INTO people_domain_teammembershiphistory (uuid, effective_at, actor_id, employee_id, from_team_id, to_team_id)
       VALUES ($1, $2, $3, $4, $5, $6)`, [randomUUID(), now(), user_id_of(actor), locked.uuid, old_team, team ? team.uuid : null])
    await audit({ actor, action: 'people.membership.changed', target: saved, changes: { from_team: old_team, to_team: team ? String(team.uuid) : null } })
    // ADR-0168: the new main Team is no longer the second one; BackOffice and "no Team" have no second Team.
    const extra = await extra_teams_of(locked.uuid)
    if (extra.length) await replace_extra_teams(actor, saved, !team || team.code.toUpperCase() === 'BACKOFFICE' ? [] : extra.filter(x => x.team !== String(team.uuid)))
    return saved
  })
}

export async function update_self_profile(o: { actor: UserLike; validated_data: Record<string, any> }): Promise<Employee> {
  return update_employee_details({ actor: o.actor, employee: await require_employee_profile(o.actor), validated_data: o.validated_data })
}

export type { RequestUser }
