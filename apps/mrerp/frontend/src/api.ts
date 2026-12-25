import type { Wall, AdminOverview, MatrixData, PermissionGrant, RoleMember, ApprovalArchive, ApprovalCategory, ApprovalFormOptions, ApprovalPositions, ApprovalRecurring, ApprovalRequest, ApprovalRequestDetail, ApprovalResourceType, ApprovalTotals, ApprovalWeek, AccessAccount, AccountCommandResponse, AttendanceRow, AuditEvent, CandidateAttachment, DashboardData, DocumentFolder, Employee, CareerInput, CareerLog, EmployeeHistory, FeedAudienceOptions, FeedComment, FeedHighlights, FeedPost, Goal, HiringRequest, InternalDocument, JobOpening, LeaderboardRow, LeaveRequest, Page, PersonalPreferences, Phase3AudienceOptions, ReactionKind, Recognition, RecruitmentApplication, Recurrence, RewardAudienceMember, Session, StarBalance, StarLedgerEntry, TaskAttachment, Team, TeamLeader, WorkTask, ReactionPerson } from './types'
import { fetchAllPages } from './pages'

let csrfCookieName = import.meta.env.VITE_CSRF_COOKIE_NAME || 'csrftoken'
function csrfToken() {
  return document.cookie
    .split('; ')
    .find((item) => item.startsWith(`${csrfCookieName}=`))
    ?.split('=')[1] ?? ''
}

const activeRequests = new Set<Promise<unknown>>()
let switchingIdentity = false
const debugSwitchPath = '/api/v1/auth/debug/switch/'

export function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (switchingIdentity && path !== debugSwitchPath) {
    return Promise.reject(new DOMException('Đang chuyển vai trò.', 'AbortError'))
  }
  const operation = performRequest<T>(path, init)
  activeRequests.add(operation)
  return operation.finally(() => activeRequests.delete(operation))
}

async function performRequest<T>(path: string, init: RequestInit): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase()
  const response = await fetch(path, {
    credentials: 'include',
    ...init,
    headers: {
      ...(init.body && !(init.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
      ...(method !== 'GET' ? { 'X-CSRFToken': csrfToken() } : {}),
      ...(method === 'POST' && path.includes('/account/') ? { 'Idempotency-Key': crypto.randomUUID() } : {}),
      ...init.headers,
    },
  })
  if (response.status === 204) return undefined as T
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) {
    if ((response.status === 401 || response.status === 403) && !path.startsWith('/api/v1/auth/')) {
      window.dispatchEvent(new Event('mrerp:verify-session'))
    }
    // ADR-0166: CRM was paused while this page was open.
    if (response.status === 403 && payload.detail === 'CRM tạm khóa') window.dispatchEvent(new Event('mrerp:crm-locked'))
    const errorDetails = payload.errors && typeof payload.errors === 'object'
      ? Object.values(payload.errors as Record<string, unknown>).flat(2).join(' ')
      : ''
    const message = errorDetails || payload.detail || 'Có lỗi xảy ra.'
    const correlation = payload.correlation_id ? ` (Mã lỗi: ${payload.correlation_id})` : ''
    throw Object.assign(new Error(`${String(message)}${correlation}`), { code: typeof payload.code === 'string' ? payload.code : '', status: response.status, retry_at: typeof payload.retry_at === 'string' ? payload.retry_at : null })
  }
  return payload as T
}

async function switchPersona(username: string): Promise<Session> {
  if (switchingIdentity) throw new Error('Đang chuyển vai trò.')
  switchingIdentity = true
  try {
    // Django rotates the session on identity change. Finish old requests first:
    // an anonymous response using the removed session can clear the new cookie.
    await Promise.allSettled([...activeRequests])
    return await request<Session>(debugSwitchPath, {
      method: 'POST', body: JSON.stringify({ username }),
    })
  } finally {
    switchingIdentity = false
  }
}

async function requestAll<T>(path: string): Promise<T[]> {
  return fetchAllPages<T>(path, p => request<Page<T>>(p), window.location.origin)
}

/** What a person edits on Hồ sơ của tôi (18/12/2026: phone, email, bank and account added). */
export type MyProfile = { display_name: string; date_of_birth: string | null; address: string; phone?: string; email?: string; bank_name?: string; bank_account?: string; expected_version: number }

export const api = {
  session: async () => { const session = await request<Session>('/api/v1/auth/session/'); csrfCookieName = session.csrf_cookie_name ?? 'csrftoken'; return session },
  // The login reply is the bare actor; read the full session right after so the page has what a reload has
  // (e.g. can_view_as for "Xem như"). If that read fails, keep the login reply.
  login: async (username: string, password: string) => {
    const actor = await request<Session>('/api/v1/auth/login/', { method: 'POST', body: JSON.stringify({ username, password }) })
    try { return await api.session() } catch { return actor }
  },
  logout: async () => { const result = await request<{ logout_url?: string; detail?: string } | undefined>('/api/v1/auth/logout/', { method: 'POST' }); if (result?.logout_url) window.location.assign(result.logout_url); else if (result?.detail) window.location.assign('/?login_error=logout_incomplete') },
  retryIdentity: (uuid: string) => request<AccountCommandResponse>(`/api/v1/people/employees/${uuid}/account/retry/`, { method: 'POST' }),
  switchPersona,
  me: () => request<Employee>('/api/v1/people/employees/me/'),
  updateMe: (payload: MyProfile) =>
    request<Employee>('/api/v1/people/employees/me/', { method: 'PATCH', body: JSON.stringify(payload) }),
  /** 18/12/2026: save and tick "Tôi đã kiểm tra và xác nhận đúng" (once). */
  confirmMe: (payload: MyProfile) =>
    request<Employee>('/api/v1/people/employees/me/confirm/', { method: 'POST', body: JSON.stringify(payload) }),
  uploadBankQr: (file: File) => { const form = new FormData(); form.append('file', file); return request<Employee>('/api/v1/people/employees/me/bank-qr/', { method: 'POST', body: form }) },
  removeBankQr: () => request<Employee>('/api/v1/people/employees/me/bank-qr/', { method: 'DELETE' }),
  changeOwnPassword: (current_password: string, new_password: string) =>
    request<void>('/api/v1/people/employees/me/change-password/', { method: 'POST', body: JSON.stringify({ current_password, new_password }) }),
  employees: ({ search = '', team = '', page = 1, employment_status = '' }: { search?: string; team?: string; page?: number; employment_status?: string } = {}) => {
    const params = new URLSearchParams({ page: String(page) })
    if (search) params.set('search', search)
    if (team) params.set('team', team)
    if (employment_status) params.set('employment_status', employment_status)
    return request<Page<Employee> & {status_counts: {all: number; official: number; probation: number}}>(`/api/v1/people/employees/?${params}`)
  },
  allEmployees: (search = '') => requestAll<Employee>(`/api/v1/people/employees/?search=${encodeURIComponent(search)}`),
  hireSources: () => request<{ sources: { value: string; label: string }[]; statuses: { value: string; label: string }[] }>('/api/v1/people/employees/hire-sources/'),
  employee: (uuid: string) => request<Employee>(`/api/v1/people/employees/${uuid}/`),
  createEmployee: (payload: { employee_code: string; display_name: string; create_account: boolean; username: string; joined_on: string | null; cv_url: string; hire_source: string; employment_status: string }) =>
    request<Employee>('/api/v1/people/employees/', { method: 'POST', body: JSON.stringify(payload) }),
  updateEmployee: (uuid: string, payload: Record<string, unknown>) =>
    request<Employee>(`/api/v1/people/employees/${uuid}/`, { method: 'PATCH', body: JSON.stringify(payload) }),
  promoteEmployee: (uuid: string, note: string) =>
    request<Employee>(`/api/v1/people/employees/${uuid}/promote/`, { method: 'POST', body: JSON.stringify({ note }) }),
  assignTeam: (uuid: string, team_uuid: string | null) =>
    request<Employee>(`/api/v1/people/employees/${uuid}/membership/`, { method: 'PUT', body: JSON.stringify({ team_uuid }) }),
  employeeHistory: (uuid: string) => request<EmployeeHistory>(`/api/v1/people/employees/${uuid}/history/`),
  /** ADR-0168: HR/CEO give a person a second Team (and its market), or take it away with null. */
  setExtraTeam: (uuid: string, team_uuid: string | null, market: string) =>
    request<Employee>(`/api/v1/people/employees/${uuid}/extra-team/`, { method: 'PUT', body: JSON.stringify({ team_uuid, market }) }),
  career: (uuid: string) => request<CareerLog>(`/api/v1/people/employees/${uuid}/career/`),
  saveCareer: (uuid: string, entry: string | null, payload: CareerInput) =>
    request<CareerLog>(`/api/v1/people/employees/${uuid}/career/${entry ? `${entry}/` : ''}`, { method: entry ? 'PATCH' : 'POST', body: JSON.stringify(payload) }),
  removeCareer: (uuid: string, entry: string) => request<CareerLog>(`/api/v1/people/employees/${uuid}/career/${entry}/`, { method: 'DELETE' }),
  handoverAccount: (uuid: string, payload: { employee_code: string; display_name: string; ended_on: string; joined_on: string; team: string | null; note: string; expected_version: number }) =>
    request<AccountCommandResponse>(`/api/v1/people/employees/${uuid}/account/handover/`, { method: 'POST', body: JSON.stringify(payload) }),
  provisionAccount: (uuid: string, username: string) =>
    request<AccountCommandResponse>(`/api/v1/people/employees/${uuid}/account/provision/`, { method: 'POST', body: JSON.stringify({ username }) }),
  resetEmployeePassword: (uuid: string) =>
    request<AccountCommandResponse>(`/api/v1/people/employees/${uuid}/account/reset-password/`, { method: 'POST' }),
  lockEmployeeAccount: (uuid: string) =>
    request<AccountCommandResponse>(`/api/v1/people/employees/${uuid}/account/lock/`, { method: 'POST' }),
  unlockEmployeeAccount: (uuid: string) =>
    request<AccountCommandResponse>(`/api/v1/people/employees/${uuid}/account/unlock/`, { method: 'POST' }),
  changeEmployment: (uuid: string, command: 'pause' | 'terminate' | 'reactivate', note: string) =>
    request<Employee>(`/api/v1/people/employees/${uuid}/employment/`, { method: 'POST', body: JSON.stringify({ command, note }) }),
  importEmployees: (file: File) => {
    const formData = new FormData()
    formData.append('file', file)
    return request<{ created: number }>('/api/v1/people/employees/import-csv/', { method: 'POST', body: formData })
  },
  exportEmployees: async () => {
    const response = await fetch('/api/v1/people/employees/export-csv/', { credentials: 'include' })
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}))
      throw new Error(payload.detail || 'KhÃ´ng thá»ƒ xuáº¥t danh sÃ¡ch nhÃ¢n sá»±.')
    }
    return response.blob()
  },
  accessAccounts: () => request<AccessAccount[]>('/api/v1/people/access/'),
  updateAccessBundle: (employee_uuid: string, bundle: 'staff' | 'leader' | 'hr' | 'ceo') =>
    request<void>('/api/v1/people/access/bundle/', { method: 'PUT', body: JSON.stringify({ employee_uuid, bundle }) }),
  auditEvents: () => request<Page<AuditEvent>>('/api/v1/people/audit/'),
  // ADR-0161: Quản trị hệ thống.
  adminOverview: () => request<AdminOverview>('/api/v1/people/admin/overview/'),
  adminMatrix: () => request<MatrixData>('/api/v1/people/admin/matrix/'),
  setMatrixCell: (body: { role_key: string; code: string; on: boolean; version: number }) =>
    request<{ version: number; affected: number }>('/api/v1/people/admin/matrix/cell/', { method: 'PUT', body: JSON.stringify(body) }),
  roleMembers: (key: string) => request<RoleMember[]>(`/api/v1/people/admin/roles/${encodeURIComponent(key)}/members/`),
  setRoleMember: (key: string, body: { employee_uuid: string; on: boolean }) =>
    request<void>(`/api/v1/people/admin/roles/${encodeURIComponent(key)}/members/`, { method: 'PUT', body: JSON.stringify(body) }),
  adminGrants: (status: 'active' | 'all' = 'active') => request<PermissionGrant[]>(`/api/v1/people/admin/grants/?status=${status}`),
  createGrant: (body: { employee_uuid: string; code: string; expires_on?: string | null; note?: string }) =>
    request<PermissionGrant>('/api/v1/people/admin/grants/', { method: 'POST', body: JSON.stringify(body) }),
  revokeGrant: (uuid: string) =>
    request<PermissionGrant>(`/api/v1/people/admin/grants/${uuid}/revoke/`, { method: 'POST', body: JSON.stringify({}) }),
  teams: () => request<Page<Team>>('/api/v1/people/teams/'),
  allTeams: () => requestAll<Team>('/api/v1/people/teams/'),
  createTeam: (payload: { code: string; name: string }) =>
    request<Team>('/api/v1/people/teams/', { method: 'POST', body: JSON.stringify(payload) }),
  // ADR-0147: Team logo (HR/CEO or the Team's Leader) and the khối of one person.
  uploadTeamLogo: (uuid: string, file: File) => { const form = new FormData(); form.append('logo', file); return request<Team>(`/api/v1/people/teams/${uuid}/logo/`, { method: 'POST', body: form }) },
  removeTeamLogo: (uuid: string) => request<void>(`/api/v1/people/teams/${uuid}/logo/`, { method: 'DELETE' }),
  setTeamBlock: (uuid: string, employee_uuid: string, block: string) => request<{ employee_uuid: string; block: string }>(`/api/v1/people/teams/${uuid}/blocks/`, { method: 'PUT', body: JSON.stringify({ employee_uuid, block }) }),
  updateTeam: (uuid: string, payload: { code?: string; name?: string; group_name?: string; block_split?: string }) =>
    request<Team>(`/api/v1/people/teams/${uuid}/`, { method: 'PATCH', body: JSON.stringify(payload) }),
  archiveTeam: (uuid: string) =>
    request<Team>(`/api/v1/people/teams/${uuid}/archive/`, { method: 'POST' }),
  addLeader: (teamUuid: string, employeeUuid: string) =>
    request<TeamLeader>(`/api/v1/people/teams/${teamUuid}/leaders/`, { method: 'POST', body: JSON.stringify({ employee_uuid: employeeUuid }) }),
  teamLeaders: (teamUuid: string) => request<TeamLeader[]>(`/api/v1/people/teams/${teamUuid}/leaders/`),
  removeLeader: (teamUuid: string, employeeUuid: string) =>
    request<void>(`/api/v1/people/teams/${teamUuid}/leaders/${employeeUuid}/`, { method: 'DELETE' }),
  leaveRequests: async () => ({ results: await requestAll<LeaveRequest>('/api/v1/leave/requests/') }),
  leaveApprovers: () => request<{route:'team'|'captain'|'ceo';reviews_team?:boolean;approvers:{uuid:string;employee_code:string;display_name:string}[];default_approver_uuid:string|null;hr_followers?:{uuid:string;employee_code:string;display_name:string}[];default_hr_follower_uuid?:string|null}>('/api/v1/leave/requests/approver-options/'),
  submitLeave: (payload: { start_date: string; end_date: string; start_period?: string; end_period?: string; reason: string; approver_uuid?: string; hr_follower_uuid?: string; kind?: 'leave' | 'late' | 'early' | 'out' | 'remote'; late_minutes?: number }) =>
    request<LeaveRequest>('/api/v1/leave/requests/', { method: 'POST', body: JSON.stringify(payload) }),
  updateLeave: (uuid: string, payload: { start_date: string; end_date: string; start_period?: string; end_period?: string; reason: string; approver_uuid?: string; hr_follower_uuid?: string; kind?: 'leave' | 'late' | 'early' | 'out' | 'remote'; late_minutes?: number; expected_version: number }) =>
    request<LeaveRequest>(`/api/v1/leave/requests/${uuid}/`, { method: 'PATCH', body: JSON.stringify(payload) }),
  reviewLeave: (uuid: string, decision: 'approved' | 'rejected', note = '') =>
    request<LeaveRequest>(`/api/v1/leave/requests/${uuid}/review/`, { method: 'POST', body: JSON.stringify({ decision, note }) }),
  attendance: (month: string) => request<AttendanceRow[]>(`/api/v1/leave/attendance/?month=${encodeURIComponent(month)}`),
  adjustAttendance: (payload: { employee_uuid: string; month: string; days: number; reason: string }) =>
    request<AttendanceRow>('/api/v1/leave/attendance/adjust/', { method: 'POST', body: JSON.stringify(payload) }),
  dashboard: () => request<DashboardData>('/api/v1/dashboard/'),
  readNotification: (uuid: string) => request<void>(`/api/v1/dashboard/notifications/${uuid}/read/`, { method: 'POST' }),
  readAllNotifications: () => request<void>('/api/v1/dashboard/notifications/read-all/', { method: 'POST' }),
  feedPosts: (page = 1, filter: '' | 'official' | 'team' | 'saved' = '', wall = '') => request<Page<FeedPost>>(`/api/v1/feed/posts/?page=${page}${filter ? `&filter=${filter}` : ''}${wall ? `&wall=${encodeURIComponent(wall)}` : ''}`),
  /** ADR-0195: `who` is an employee uuid or staff code. */
  wall: (who: string) => request<Wall>(`/api/v1/feed/walls/${encodeURIComponent(who)}/`),
  feedHighlights: () => request<FeedHighlights>('/api/v1/feed/highlights/'),
  feedAudience: () => request<FeedAudienceOptions>('/api/v1/feed/audience-options/'),
  feedPost: (uuid: string) => request<FeedPost>(`/api/v1/feed/posts/${uuid}/`),
  /** how many posts others wrote after this moment */
  feedFresh: (after: string, filter: string) => request<{ count: number }>(`/api/v1/feed/fresh/?after=${encodeURIComponent(after)}${filter ? `&filter=${filter}` : ''}`),
  createFeedPost: (payload: { mentions?: string[]; content: string; company_scope: boolean; employee_uuids: string[]; team_uuids: string[]; is_official: boolean; attachments: File[]; wall_owner_uuid?: string; poll?: { options: string[]; multiple: boolean; days: number } }) => {
    const form = new FormData()
    if (payload.wall_owner_uuid) form.append('wall_owner_uuid', payload.wall_owner_uuid)
    form.append('content', payload.content)
    form.append('company_scope', String(payload.company_scope))
    form.append('employee_uuids', JSON.stringify(payload.employee_uuids))
    form.append('team_uuids', JSON.stringify(payload.team_uuids))
    form.append('is_official', String(payload.is_official))
    payload.attachments.forEach((file) => form.append('attachments', file))
    if (payload.mentions?.length) form.append('mentions', JSON.stringify(payload.mentions))
    if (payload.poll) form.append('poll', JSON.stringify(payload.poll))
    return request<FeedPost>('/api/v1/feed/posts/', { method: 'POST', body: form })
  },
  deleteFeedPost: (uuid: string) => request<void>(`/api/v1/feed/posts/${uuid}/`, { method: 'DELETE' }),
  editFeedPost: (uuid: string, content: string, mentions: string[] = []) => request<FeedPost>(`/api/v1/feed/posts/${uuid}/`, { method: 'PATCH', body: JSON.stringify({ content, mentions }) }),
  pinFeedPost: (uuid: string, pinned: boolean) => request<FeedPost>(`/api/v1/feed/posts/${uuid}/pin/`, { method: pinned ? 'PUT' : 'DELETE' }),
  commentPost: (uuid: string, draft: { content: string; photo?: File; sticker?: string; mentions?: string[] }, parent_uuid?: string) => {
    if (!draft.photo) return request<FeedComment>(`/api/v1/feed/posts/${uuid}/comments/`, { method: 'POST', body: JSON.stringify({ content: draft.content, sticker: draft.sticker, mentions: draft.mentions, parent_uuid }) })
    const form = new FormData()
    form.append('content', draft.content); form.append('photo', draft.photo)
    if (draft.mentions?.length) form.append('mentions', JSON.stringify(draft.mentions))
    if (parent_uuid) form.append('parent_uuid', parent_uuid)
    return request<FeedComment>(`/api/v1/feed/posts/${uuid}/comments/`, { method: 'POST', body: form })
  },
  votePoll: (uuid: string, option: string) => request<void>(`/api/v1/feed/posts/${uuid}/vote/`, { method: 'PUT', body: JSON.stringify({ option }) }),
  saveFeedPost: (uuid: string, saved: boolean) => request<void>(`/api/v1/feed/posts/${uuid}/save/`, { method: saved ? 'PUT' : 'DELETE' }),
  feedPostSeen: (uuid: string) => request<{ seen: FeedAudienceOptions['employees']; waiting: FeedAudienceOptions['employees'] }>(`/api/v1/feed/posts/${uuid}/seen/`),
  markFeedPostSeen: (uuid: string) => request<void>(`/api/v1/feed/posts/${uuid}/seen/`, { method: 'POST' }),
  remindFeedPost: (uuid: string) => request<{ sent: number }>(`/api/v1/feed/posts/${uuid}/remind/`, { method: 'POST' }),
  deleteFeedComment: (uuid: string) => request<void>(`/api/v1/feed/comments/${uuid}/`, { method: 'DELETE' }),
  reactPost: (uuid: string, kind: ReactionKind | null) => request<void>(`/api/v1/feed/posts/${uuid}/reaction/`, kind ? { method: 'PUT', body: JSON.stringify({ kind }) } : { method: 'DELETE' }),
  postReactions: (uuid: string) => request<{ results: ReactionPerson[] }>(`/api/v1/feed/posts/${uuid}/reaction/`),
  commentReactions: (uuid: string) => request<{ results: ReactionPerson[] }>(`/api/v1/feed/comments/${uuid}/reaction/`),
  reactComment: (uuid: string, kind: ReactionKind | null) => request<void>(`/api/v1/feed/comments/${uuid}/reaction/`, kind ? { method: 'PUT', body: JSON.stringify({ kind }) } : { method: 'DELETE' }),
  sharePost: (uuid: string, payload: { content: string; company_scope: boolean; employee_uuids: string[]; team_uuids: string[] }) => request<FeedPost>(`/api/v1/feed/posts/${uuid}/share/`, { method: 'POST', body: JSON.stringify(payload) }),
  tasks: () => request<Page<WorkTask>>('/api/v1/tasks/tasks/'),
  allTasks: () => requestAll<WorkTask>('/api/v1/tasks/tasks/'),
  taskOptions: () => request<import('./types').TaskOptions>('/api/v1/tasks/tasks/assignment-options/'),
  createTask: (payload: { title: string; description: string; assignee_uuid: string; due_at: string; goal_uuid: string | null }) => request<WorkTask>('/api/v1/tasks/tasks/', { method: 'POST', body: JSON.stringify(payload) }),
  updateTask: (uuid: string, payload: Record<string, unknown>) => request<WorkTask>(`/api/v1/tasks/tasks/${uuid}/`, { method: 'PATCH', body: JSON.stringify(payload) }),
  transitionTask: (uuid: string, action: 'submit' | 'accept' | 'rework', note = '') => request<WorkTask>(`/api/v1/tasks/tasks/${uuid}/transition/`, { method: 'POST', body: JSON.stringify({ action, note }) }),
  uploadTaskAttachments: (uuid: string, kind: 'brief' | 'evidence', files: File[]) => {
    const form = new FormData()
    form.append('kind', kind)
    files.forEach((file) => form.append('attachments', file))
    return request<TaskAttachment[]>(`/api/v1/tasks/tasks/${uuid}/attachments/`, { method: 'POST', body: form })
  },
  deleteTaskAttachment: (uuid: string) => request<void>(`/api/v1/tasks/attachments/${uuid}/`, { method: 'DELETE' }),
  goals: () => request<Page<Goal>>('/api/v1/tasks/goals/'),
  allGoals: () => requestAll<Goal>('/api/v1/tasks/goals/'),
  createGoal: (payload: { title: string; description: string; scope: 'team' | 'company'; team_uuid: string | null; period: 'day' | 'week' | 'month' | 'quarter'; starts_on: string; ends_on: string }) => request<Goal>('/api/v1/tasks/goals/', { method: 'POST', body: JSON.stringify(payload) }),
  recurrences: () => request<Page<Recurrence>>('/api/v1/tasks/recurrences/'),
  allRecurrences: () => requestAll<Recurrence>('/api/v1/tasks/recurrences/'),
  createRecurrence: (payload: { title: string; description: string; assignee_uuid: string; goal_uuid: string | null; frequency: 'daily' | 'weekly' | 'monthly'; interval: number; start_at: string; deadline_offset_minutes: number; end_date: string | null }) => request<Recurrence>('/api/v1/tasks/recurrences/', { method: 'POST', body: JSON.stringify(payload) }),
  recurrenceCommand: (uuid: string, command: 'pause' | 'resume' | 'stop') => request<Recurrence>(`/api/v1/tasks/recurrences/${uuid}/${command}/`, { method: 'POST' }),
  preferences: () => request<PersonalPreferences>('/api/v1/settings/me/'),
  updateStartScreen: (start_screen: string) => request<{ start_screen: string }>('/api/v1/settings/me/start-screen/', { method: 'PUT', body: JSON.stringify({ start_screen }) }),
  updatePreferences: (social_notifications_enabled: boolean) => request<PersonalPreferences>('/api/v1/settings/me/', {
    method: 'PATCH', body: JSON.stringify({ social_notifications_enabled }),
  }),
  recruitmentOptions: () => request<{ teams: Phase3AudienceOptions['teams']; positions: Array<{uuid: string; title: string; url: string; content: string}> }>('/api/v1/recruitment/options/'),
  recruitmentRequests: async () => ({ results: await requestAll<HiringRequest>('/api/v1/recruitment/requests/') }),
  createRecruitmentRequest: (payload: { team_uuid: string; jd_document?: string | null; title: string; headcount: number; justification?: string; submit?: boolean; utilization_plan?: string }) =>
    request<HiringRequest>('/api/v1/recruitment/requests/', { method: 'POST', body: JSON.stringify(payload) }),
  reviewRecruitmentRequest: (uuid: string, decision: 'approved' | 'rejected', note = '') =>
    request<HiringRequest>(`/api/v1/recruitment/requests/${uuid}/review/`, { method: 'POST', body: JSON.stringify({ decision, note }) }),
  recruitmentOpenings: async () => ({ results: await requestAll<JobOpening>('/api/v1/recruitment/openings/') }),
  recruitmentApplications: async () => ({ results: await requestAll<RecruitmentApplication>('/api/v1/recruitment/applications/') }),
  createRecruitmentApplication: (payload: { opening_uuid: string; full_name: string; email: string; phone: string; source: string }) =>
    request<RecruitmentApplication>('/api/v1/recruitment/applications/', { method: 'POST', body: JSON.stringify(payload) }),
  transitionRecruitmentApplication: (uuid: string, stage: RecruitmentApplication['stage'], note = '') =>
    request<RecruitmentApplication>(`/api/v1/recruitment/applications/${uuid}/transition/`, { method: 'POST', body: JSON.stringify({ stage, note }) }),
  convertRecruitmentApplication: (uuid: string, payload: { employee_code: string; create_account: boolean; username: string }) =>
    request<AccountCommandResponse>(`/api/v1/recruitment/applications/${uuid}/convert-to-employee/`, { method: 'POST', body: JSON.stringify(payload) }),
  uploadCandidateAttachments: (uuid: string, files: File[]) => {
    const form = new FormData()
    files.forEach((file) => form.append('attachments', file))
    return request<CandidateAttachment[]>(`/api/v1/recruitment/applications/${uuid}/attachments/`, { method: 'POST', body: form })
  },
  documentAudience: () => request<Phase3AudienceOptions>('/api/v1/documents/audience-options/'),
  documentFolders: (includeArchived = false) => requestAll<DocumentFolder>(`/api/v1/documents/folders/${includeArchived ? '?include_archived=true' : ''}`),
  createDocumentFolder: (name: string) => request<DocumentFolder>('/api/v1/documents/folders/', {method:'POST',body:JSON.stringify({name})}),
  renameDocumentFolder: (uuid: string, name: string, expected_version: number) => request<DocumentFolder>(`/api/v1/documents/folders/${uuid}/`, {method:'PATCH',body:JSON.stringify({name,expected_version})}),
  documents: async (includeArchived = false, folderUuid?: string) => { const query = new URLSearchParams(); if(includeArchived)query.set('include_archived','true'); if(folderUuid)query.set('folder_uuid',folderUuid); const results = await requestAll<InternalDocument>(`/api/v1/documents/documents/?${query}`); return { results, count: results.length, next: null, previous: null } },
  createDocument: (payload: { folder_uuid?: string; title: string; description: string; category: string; scope: InternalDocument['scope']; team_uuids: string[]; employee_uuids: string[]; external_url: string }) => {
    const form = new FormData()
    form.append('title', payload.title)
    form.append('description', payload.description)
    form.append('category', payload.category)
    if(payload.folder_uuid) form.append('folder_uuid',payload.folder_uuid)
    form.append('scope', payload.scope)
    form.append('team_uuids', JSON.stringify(payload.team_uuids))
    form.append('employee_uuids', JSON.stringify(payload.employee_uuids))
    form.append('external_url', payload.external_url)
    return request<InternalDocument>('/api/v1/documents/documents/', { method: 'POST', body: form })
  },
  archiveDocument: (uuid: string) => request<InternalDocument>(`/api/v1/documents/documents/${uuid}/archive/`, { method: 'POST' }),
  restoreDocument: (uuid: string) => request<InternalDocument>(`/api/v1/documents/documents/${uuid}/restore/`, { method: 'POST' }),
  recognitions: () => request<Page<Recognition>>('/api/v1/rewards/recognitions/'),
  rewardAudience: () => request<RewardAudienceMember[]>('/api/v1/rewards/audience-options/'),
  createRecognition: (payload: { recipient_uuids: string[]; category: string; message: string }) =>
    request<Recognition>('/api/v1/rewards/recognitions/', { method: 'POST', body: JSON.stringify(payload) }),
  grantStars: (payload: { employee_uuid: string; amount: number; reason: string }) =>
    request<StarLedgerEntry>('/api/v1/rewards/stars/grant/', { method: 'POST', body: JSON.stringify(payload) }),
  myStarBalance: () => request<StarBalance>('/api/v1/rewards/stars/me/'),
  leaderboard: (period: 'month' | 'quarter' | 'year') => request<LeaderboardRow[]>(`/api/v1/rewards/leaderboard/?period=${period}`),
  // ADR-0093 Yêu cầu chính thức
  approvalOptions: () => request<ApprovalFormOptions>('/api/v1/approvals/form-options/'),
  approvalRequests: (scope: 'todo' | 'mine' | 'all') => requestAll<ApprovalRequest>(`/api/v1/approvals/requests/?scope=${scope}`),
  approvalRequest: (uuid: string) => request<ApprovalRequestDetail>(`/api/v1/approvals/requests/${uuid}/`),
  approvalRecurring: () => request<{ results: ApprovalRecurring[] }>('/api/v1/approvals/recurring/'),
  stopApprovalRecurring: (uuid: string) => request<void>(`/api/v1/approvals/recurring/${uuid}/stop/`, { method: 'POST' }),
  approvalTotals: (month: string) => request<ApprovalTotals>(`/api/v1/approvals/report/totals/?month=${month}`),
  /** Without a week: the last one that is over. */
  approvalWeek: (week: string) => request<ApprovalWeek>(`/api/v1/approvals/report/week/${week ? `?week=${week}` : ''}`),
  createApproval: (form: FormData) => request<ApprovalRequestDetail>('/api/v1/approvals/requests/', { method: 'POST', body: form }),
  decideApproval: (uuid: string, decision: 'approve' | 'reject' | 'refuse', note: string, expected_version: number, extra: { quote?: string; voucher_no?: string; confirm_lock?: boolean; paid_amount?: number; mismatch_reason?: string; fund_uuid?: string | null; files?: File[] } = {}) => {
    if (extra.files?.length || extra.paid_amount != null) {
      const form = new FormData()
      form.append('decision', decision)
      form.append('note', note)
      form.append('expected_version', String(expected_version))
      if (extra.paid_amount != null) form.append('paid_amount', String(extra.paid_amount))
      if (extra.mismatch_reason) form.append('mismatch_reason', extra.mismatch_reason)
      if (extra.fund_uuid) form.append('fund_uuid', extra.fund_uuid)
      for (const f of extra.files ?? []) form.append('files', f)
      return request<ApprovalRequestDetail>(`/api/v1/approvals/requests/${uuid}/decide/`, { method: 'POST', body: form })
    }
    return request<ApprovalRequestDetail>(`/api/v1/approvals/requests/${uuid}/decide/`, { method: 'POST', body: JSON.stringify({ decision, note, expected_version, ...extra }) })
  },
  addApprovalQuote: (uuid: string, form: FormData) => request<ApprovalRequestDetail>(`/api/v1/approvals/requests/${uuid}/quotes/`, { method: 'POST', body: form }),
  removeApprovalQuote: (uuid: string, quote: string, expected_version: number) => request<ApprovalRequestDetail>(`/api/v1/approvals/requests/${uuid}/quotes/${quote}/delete/`, { method: 'POST', body: JSON.stringify({ expected_version }) }),
  approvalCategories: () => request<ApprovalCategory[]>('/api/v1/approvals/settings/categories/'),
  addApprovalCategory: (body: { name: string; buyer_uuid: string | null }) => request<ApprovalCategory>('/api/v1/approvals/settings/categories/', { method: 'POST', body: JSON.stringify(body) }),
  updateApprovalCategory: (uuid: string, body: { name?: string; buyer_uuid?: string | null; is_active?: boolean }) => request<ApprovalCategory>(`/api/v1/approvals/settings/categories/${uuid}/`, { method: 'PATCH', body: JSON.stringify(body) }),
  resubmitApproval: (uuid: string, form: FormData) => request<ApprovalRequestDetail>(`/api/v1/approvals/requests/${uuid}/resubmit/`, { method: 'POST', body: form }),
  cancelApproval: (uuid: string, expected_version: number) => request<ApprovalRequestDetail>(`/api/v1/approvals/requests/${uuid}/cancel/`, { method: 'POST', body: JSON.stringify({ expected_version }) }),
  requestAdvance: (uuid: string, expected_version: number) => request<ApprovalRequestDetail>(`/api/v1/approvals/requests/${uuid}/advance/`, { method: 'POST', body: JSON.stringify({ expected_version }) }),
  deleteApproval: (uuid: string, reason: string, expected_version: number) => request<void>(`/api/v1/approvals/requests/${uuid}/delete/`, { method: 'POST', body: JSON.stringify({ reason, expected_version }) }),
  approvalArchive: (params: URLSearchParams) => request<ApprovalArchive>(`/api/v1/approvals/archive/?${params}`),
  approvalPositions: () => request<ApprovalPositions>('/api/v1/approvals/settings/positions/'),
  saveApprovalPositions: (body: { treasurers: string[]; payment_accountant: string | null; chief_accountant: string | null; assistants: string[]; general_accountant: string | null; purchase_head: string | null; director: string | null; hr_buyer: string | null }) => request<ApprovalPositions>('/api/v1/approvals/settings/positions/', { method: 'PUT', body: JSON.stringify(body) }),
  approvalResourceTypes: () => request<ApprovalResourceType[]>('/api/v1/approvals/settings/resource-types/'),
  addApprovalResourceType: (name: string) => request<ApprovalResourceType>('/api/v1/approvals/settings/resource-types/', { method: 'POST', body: JSON.stringify({ name }) }),
  toggleApprovalResourceType: (uuid: string, is_active: boolean) => request<ApprovalResourceType>(`/api/v1/approvals/settings/resource-types/${uuid}/`, { method: 'PATCH', body: JSON.stringify({ is_active }) }),
  delegateApproval: (delegate_uuid: string) => request<{ delegation: ApprovalPositions['delegation'] }>('/api/v1/approvals/settings/delegation/', { method: 'POST', body: JSON.stringify({ delegate_uuid }) }),
  revokeApprovalDelegation: () => request<void>('/api/v1/approvals/settings/delegation/', { method: 'DELETE' }),
}
