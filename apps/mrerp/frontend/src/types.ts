export type Session = {
  auth_method?: 'mock' | 'oidc' | 'native'
  csrf_cookie_name?: string
  debug_available?: boolean
  authenticated: boolean
  username?: string
  employee_uuid?: string
  employee_code?: string
  display_name?: string
  rank?: string
  capabilities?: string[]
  product_entitlements?: string[]
  csrf_token?: string
  mock_identity?: boolean
  // ADR-0095: Admin read-only view-as.
  can_view_as?: boolean
  view_as?: { real_username: string; real_name: string; real_code: string | null } | null
  debug_personas?: Array<{ username: string; label: string }>
  must_change_password?: boolean
  /** 18/12/2026: false until the person ticks "Tôi đã kiểm tra và xác nhận đúng" once; the app opens Hồ sơ của tôi first. */
  profile_confirmed?: boolean
  /** ADR-0181: the screen this person chose to open the app on. */
  start_screen?: string
}

export type Team = {
  uuid: string
  code: string
  name: string
  is_active: boolean
  leader_count: number
  // ADR-0147: Nhóm (several Teams under one name), how people split into khối, and the Team logo.
  group_name?: string
  block_split?: '' | 'ads_test' | 'google_facebook'
  logo_url?: string | null
}

export type TeamLeader = {
  uuid: string
  leader: string
  leader_name: string
  leader_code: string
  created_at: string
}

export type Employee = {
  joined_on?: string | null
  /** ADR-0155: HR-only. */
  cv_url?: string
  hire_source?: string
  hire_source_label?: string
  hire_source_options?: { value: string; label: string }[]
  can_handover_account?: boolean
  account_handovers?: { direction: 'received' | 'transferred'; username: string; employee_uuid: string; display_name: string; employee_code: string; ended_on: string; joined_on: string; created_at: string; note: string }[]
  attendance_code?: string
  identity_sync_state?: string | null
  uuid: string
  employee_code: string
  display_name: string
  job_title: string
  job_title_options?: string[]
  market?: string
  market_options?: string[]
  /** ADR-0168: Ads + Test (second title), and further Teams a person also works in, each with its market. */
  second_job_title?: string
  second_job_title_options?: string[]
  extra_teams?: ExtraTeam[]
  /** The person, the Leaders of their Teams, HR and CEO. */
  can_view_career?: boolean
  ads_code?: string
  org_block?: string
  can_edit?: boolean
  team: string | null
  team_name: string | null
  employment_status?: 'probation' | 'official' | 'paused' | 'terminated'
  employment_status_label?: string
  can_promote?: boolean
  rank?: string
  username?: string
  national_id?: string | null
  date_of_birth?: string | null
  address?: string
  /** 18/12/2026: HR/CEO and the person only. */
  phone?: string
  email?: string
  bank_name?: string
  bank_account?: string
  bank_qr_url?: string | null
  profile_confirmed_at?: string | null
  version?: number
  has_account?: boolean | null
  account_active?: boolean | null
  can_reset_password?: boolean
  can_manage_account?: boolean
  can_change_employment?: boolean
  can_provision_account?: boolean
  must_change_password?: boolean
  created_at?: string
  updated_at?: string
  temporary_password?: string
}

export type ExtraTeam = { team: string; team_name: string; market: string }

/** ADR-0168: Nhật ký sự nghiệp. `auto` periods come from the system's own history, `manual` ones were typed by HR/CEO. */
export type CareerPeriod = {
  uuid: string | null
  source: 'auto' | 'manual'
  from: string | null
  to: string | null
  current: boolean
  job_title: string
  second_job_title: string
  rank: string
  team_name: string
  market: string
  extra: { team_name: string; market: string }[]
  note: string
}
export type CareerMilestone = { date: string; kind: 'joined' | 'official' | 'paused' | 'reactivated' | 'terminated'; note: string }
export type CareerLog = { can_edit: boolean; periods: CareerPeriod[]; milestones: CareerMilestone[]; job_titles?: string[]; team_names?: string[] }
export type CareerInput = { from: string | null; to: string | null; job_title: string; team_name: string; market: string; note: string }

export type EmploymentHistory = {
  uuid: string
  from_status: string
  from_label: string
  to_status: string
  to_label: string
  note: string
  actor_name: string
  effective_at: string
}

export type MembershipHistory = {
  uuid: string
  from_team: string | null
  from_team_name: string | null
  to_team: string | null
  to_team_name: string | null
  actor_name: string
  effective_at: string
}

export type EmployeeHistory = {
  employment: EmploymentHistory[]
  membership: MembershipHistory[]
}

export type AccountCommandResponse = {
  employee: Employee
  temporary_password?: string
}

export type AccessAccount = {
  employee_uuid: string
  employee_code: string
  display_name: string
  team_name: string | null
  username: string | null
  account_active: boolean
  groups: string[]
  capabilities: string[]
}

export type AuditEvent = {
  uuid: string
  actor_name: string | null
  action: string
  target_type: string
  target_uuid: string
  changes: Record<string, unknown>
  correlation_id: string | null
  created_at: string
}

export type Page<T> = {
  count: number
  next: string | null
  previous: string | null
  results: T[]
}

export type LeaveRequest = {
  /** 'late' / 'early' = Xin đi muộn / về sớm (17/12/2026): one day with late_minutes, never leave in Bảng công */
  kind?: 'leave' | 'late' | 'early' | 'out' | 'remote'
  late_minutes?: number | null
  approver_uuid?: string | null
  approver_name?: string | null
  hr_follower_uuid?: string | null
  hr_follower_name?: string | null
  uuid: string
  start_period: 'am' | 'pm'
  end_period: 'am' | 'pm'
  requester_code: string
  requester_name: string
  team_name: string | null
  start_date: string
  end_date: string
  reason: string
  status: 'pending' | 'approved' | 'rejected' | 'cancelled'
  can_cancel?: boolean
  cancelled_by_name?: string | null
  cancelled_at?: string | null
  cancel_note?: string
  status_label: string
  reviewer_name: string | null
  review_note: string
  reviewed_at: string | null
  can_review: boolean
  can_edit: boolean
  version: number
  created_at: string
  updated_at: string
}

export type AttendanceRow = {
  employee_uuid: string
  employee_code: string
  display_name: string
  team_name: string | null
  month: string
  scheduled_workdays: number
  public_holiday_days: number
  approved_leave_days: number
  adjustment_days: number
  adjustment_reason: string
  projected_workdays: number
}

export type DashboardNotification = {
  uuid: string
  kind: 'feed' | 'task' | 'goal' | 'leave' | 'account' | 'recruitment' | 'performance' | 'document' | 'recognition' | 'approval'
  kind_label: string
  title: string
  body: string
  target_type: 'post' | 'task' | 'goal' | 'leave' | 'profile' | 'recruitment' | 'document' | 'recognition' | 'performance' | 'approval' | 'calendar' | 'note' | 'award' | 'payslip' | 'overtime' | 'web_clock' | 'attendance_clock' | 'star_gift' | 'reward_redemption' | 'calendar' | 'taskboard_task' | 'taskboard_todo' | 'taskboard_group' | 'note_folder' | 'feedback'
  target_uuid: string | null
  is_read: boolean
  read_at: string | null
  created_at: string
}

export type DashboardData = {
  general: {
    guides: Array<{ id: string; title: string; body: string; target: 'profile' | 'feed' }>
    company_posts: Array<{ uuid: string; author_name: string; author_code?: string; content: string; is_official: boolean; attachment_count: number; created_at: string }>
  }
  private: {
    notifications: DashboardNotification[]
    unread_count: number
    warnings: Array<{ id: string; title: string; body: string; target: 'profile' }>
  }
}

export type ReactionKind = 'like' | 'love' | 'celebrate' | 'support' | 'insightful'
export type ReactionPerson = { kind: ReactionKind; employee_code: string; display_name: string; team_name: string | null }
export type ReactionSummary = { /** the two latest colleagues, the reader left out */ names?: string[]; counts: Record<ReactionKind, number>; mine: ReactionKind | null }

export type FeedAttachment = {
  uuid: string
  original_name: string
  content_type: string
  size: number
  download_url: string
}

export type FeedComment = {
  uuid: string
  author_name: string
  author_code: string
  parent: string | null
  content: string
  deleted_at: string | null
  deletion_mode: string
  reaction_summary: ReactionSummary
  replies: FeedComment[]
  can_delete: boolean
  created_at: string
  photo_url?: string | null
  sticker?: string
  mentions?: FeedNamed[]
}

/** ADR-0198: a colleague named with "@" in a post or a comment. */
export type FeedNamed = { name: string; code: string }

export type FeedPoll = { multiple: boolean; closes_at: string; voters: number; options: { uuid: string; text: string; votes: number; mine: boolean }[] }

export type FeedPost = {
  uuid: string
  author: string
  author_name: string
  author_code: string
  content: string
  company_scope: boolean
  audience_employees: string[]
  audience_employee_names: string[]
  audience_teams: string[]
  audience_team_names: string[]
  is_official: boolean
  shared_post: null | { uuid: string; author_name: string; content: string; available: boolean; created_at: string }
  attachments: FeedAttachment[]
  comments: FeedComment[]
  reaction_summary: ReactionSummary
  deleted_at: string | null
  deletion_mode: string
  can_delete: boolean
  pinned: boolean
  can_pin: boolean
  can_edit: boolean
  edited_at: string | null
  created_at: string
  /** ADR-0195: set when the post was written on someone's wall; such a post is not on Bảng tin. */
  wall_owner?: { uuid: string; name: string; code: string } | null
  poll?: FeedPoll | null
  saved?: boolean
  mentions?: FeedNamed[]
  /** an official post that waits for this reader to look at it */
  unseen?: boolean
  /** official posts, HR and CEO only */
  seen?: { count: number; total: number } | null
}

// ADR-0195: a person's wall. Only what every working employee may see: no phone, e-mail or bank details.
export type Wall = {
  person: { uuid: string; employee_code: string; display_name: string; job_title: string; team_name: string | null; /** received this year; null when the viewer may not see rewards */ stars: number | null; working: boolean; birthday: { day: number; month: number } | null }
  is_me: boolean
  can_write: boolean
  can_message: boolean
  /** wall: written on this wall by anyone; own: the person's Bảng tin posts this viewer may see; notes: written on this wall by others; wishes: written by others today (birthday). */
  counts: { wall: number; own: number; notes: number; wishes: number }
  teammates: { uuid: string; employee_code: string; display_name: string; job_title: string }[]
  /** stars colleagues gave this person this year, newest first; null when the viewer may not see rewards */
  star_gifts: { uuid: string; amount: number; message: string; created_at: string }[] | null
}

// User 03/12/2026 (ADR-0131): Bảng tin side column. Birthdays carry day/month only.
export type FeedHighlightPerson = { employee_uuid: string; display_name: string; team_name: string | null; job_title: string }
export type FeedHighlights = {
  birthdays: Array<FeedHighlightPerson & { day: number; month: number; is_today: boolean }>
  newcomers: Array<FeedHighlightPerson & { joined_on: string | null }>
}

export type FeedAudienceOptions = {
  employees: Array<{ uuid: string; employee_code: string; display_name: string; team_uuid: string | null; team_name: string | null }>
  teams: Array<{ uuid: string; code: string; name: string }>
}

export type Phase3AudienceOptions = {
  employees: Array<{ uuid: string; employee_code: string; display_name: string; team_name: string | null }>
  teams: Array<{ uuid: string; code: string; name: string }>
}

export type TaskAttachment = {
  uuid: string
  kind: 'brief' | 'evidence'
  original_name: string
  content_type: string
  size: number
  uploaded_by_name: string
  download_url: string
  can_delete: boolean
  created_at: string
}

export type WorkTask = {
  uuid: string
  title: string
  description: string
  creator: string
  creator_name: string
  assignee: string
  assignee_name: string
  assignee_code: string
  team: string
  team_name: string
  goal: string | null
  goal_title: string | null
  due_at: string
  progress: number
  status: 'in_progress' | 'pending_review' | 'completed' | 'rework'
  status_label: string
  review_note: string
  recurrence: string | null
  scheduled_for: string | null
  version: number
  attachments: TaskAttachment[]
  can_submit: boolean
  can_review: boolean
  can_edit: boolean
  can_add_brief: boolean
  can_add_evidence: boolean
  created_at: string
  updated_at: string
}

export type Goal = {
  uuid: string
  title: string
  description: string
  scope: 'team' | 'company'
  team: string | null
  team_name: string | null
  period: 'day' | 'week' | 'month' | 'quarter'
  starts_on: string
  ends_on: string
  created_by_name: string
  is_active: boolean
  progress: number
  task_count: number
  created_at: string
  updated_at: string
}

export type Recurrence = {
  uuid: string
  title: string
  description: string
  creator_name: string
  assignee: string
  assignee_name: string
  team: string
  team_name: string
  goal: string | null
  frequency: 'daily' | 'weekly' | 'monthly'
  frequency_label: string
  interval: number
  start_at: string
  next_occurrence_at: string
  deadline_offset_minutes: number
  end_date: string | null
  status: 'active' | 'paused' | 'stopped'
  status_label: string
  can_manage: boolean
  created_at: string
}

export type TaskOptions = {
  assignees: Array<Pick<Employee, 'uuid' | 'display_name' | 'employee_code' | 'team' | 'team_name'>>
  teams: Array<Pick<Team, 'uuid' | 'name'>>
}

export type PersonalPreferences = {
  social_notifications_enabled: boolean
  mandatory_notifications: string[]
  account_active: boolean
  employment_status: string
  employment_status_label: string
  must_change_password: boolean
  updated_at: string
}

export type HiringRequest = {
  jd_document?: string | null
  jd_url?: string
  location: string
  employment_type: string
  description: string
  requirements: string
  benefits: string
  deadline: string | null
  uuid: string
  team: string
  team_name: string
  title: string
  headcount: number
  justification: string
  utilization_plan: string
  requester_name: string
  status: 'draft' | 'pending' | 'approved' | 'rejected' | 'closed'
  status_label: string
  review_note: string
  reviewed_at: string | null
  opening_uuid: string | null
  created_at: string
  updated_at: string
}

export type JobOpening = {
  content?: HiringRequest
  public_available?: boolean
  updated_at?: string
  hiring_request_deadline?: string | null
  slug: string | null
  published_at: string | null
  closed_at: string | null
  uuid: string
  hiring_request: string
  team: string
  team_name: string
  title: string
  status: 'open' | 'closed'
  status_label: string
  created_at: string
}

export type CandidateAttachment = {
  uuid: string
  original_name: string
  content_type: string
  size: number
  download_url: string
  created_at: string
}

export type ApplicationTransition = {
  uuid: string
  from_stage: string
  to_stage: string
  to_label: string
  note: string
  created_at: string
}

export type RecruitmentApplication = {
  interview_at?: string | null
  interviewer_name?: string
  recruiter_note?: string
  introduction?: string
  uuid: string
  candidate_name: string
  candidate_email?: string
  candidate_phone?: string
  candidate_source: string
  opening: string
  opening_title: string
  team_uuid: string
  team_name: string
  stage: 'new' | 'screening' | 'interview' | 'hired' | 'rejected'
  stage_label: string
  converted_employee_uuid: string | null
  version: number
  attachments?: CandidateAttachment[]
  transitions: ApplicationTransition[]
  can_manage: boolean
  can_convert: boolean
  created_at: string
  updated_at: string
}

export type DocumentFile = {
  uuid: string
  original_name: string
  content_type: string
  size: number
  download_url: string
  created_at: string
}

export type DocumentVersion = {
  uuid: string
  number: number
  note: string
  uploaded_by_name: string
  files: DocumentFile[]
  created_at: string
}

export type DocumentFolder = { uuid: string; name: string; version: number; document_count: number }

export type InternalDocument = {
  folder: string
  folder_name: string
  external_url?: string
  uuid: string
  title: string
  description: string
  category: string
  owner: string
  owner_name: string
  scope: 'company' | 'teams' | 'employees' | 'hr_confidential'
  scope_label: string
  audience_teams: string[]
  audience_team_names: string[]
  audience_employees: string[]
  audience_employee_names: string[]
  versions: DocumentVersion[]
  can_manage: boolean
  is_archived: boolean
  archived_at: string | null
  created_at: string
  updated_at: string
}

export type Recognition = {
  uuid: string
  sender: string
  sender_name: string
  sender_code: string
  recipients: string[]
  recipient_names: string[]
  category: string
  message: string
  created_at: string
}

export type RewardAudienceMember = {
  uuid: string
  employee_code: string
  display_name: string
  team_name: string | null
}

export type StarLedgerEntry = {
  uuid: string
  employee: string
  employee_name: string
  amount: number
  entry_type: 'grant' | 'adjustment'
  entry_type_label: string
  reason: string
  actor_name: string
  created_at: string
}

export type StarBalance = { balance: number; ledger: StarLedgerEntry[] }

export type LeaderboardRow = {
  rank: number
  employee_uuid: string
  display_name: string
  employee_code: string
  team_name: string | null
  stars: number
}

// ADR-0093 / ADR-0205 / ADR-0206 Yêu cầu chính thức
export type ApprovalKind = 'buy_material' | 'buy_device' | 'buy_admin' | 'buy_other' | 'advance' | 'doc_sign' | 'proposal' | 'general' | 'purchase' | 'payment' | 'payment_request' | 'payment_approval' | 'signature' | 'other'
/** Who a signing request goes to: `ceo` = CEO, `director` = Sếp duyệt. */
export type ApprovalSigner = 'ceo' | 'director'
/** amount null: this person may not see the balance of the fund. */
export type ApprovalFund = { uuid: string; name: string; amount: number | null }
export type ApprovalGroup = 'need' | 'device' | 'resource'
export type ApprovalLevel = 'high' | 'medium' | 'low'
export type ApprovalStatus = 'in_review' | 'rejected' | 'approved' | 'cancelled' | 'refused'
export type ApprovalPerson = { uuid: string; code: string; name: string }
export type ApprovalResourceType = { uuid: string; code: string; name: string; is_active: boolean; sort: number }
export type ApprovalFile = { uuid: string; name: string; size: number; content_type: string; round: number; is_bill?: boolean; download_url: string; preview_url: string | null }
export type ApprovalDecision = { round: number; step: number; step_label: string; action: 'approve' | 'reject' | 'skip' | 'resubmit' | 'cancel' | 'refuse'; via: 'direct' | 'assistant' | 'ceo_assistant' | 'delegation' | 'stand_in'; delegation_day: string | null; actor: ApprovalPerson | null; note: string; created_at: string }
export type ApprovalRequest = {
  uuid: string; code: string; title: string; kind: ApprovalKind; kind_label: string; group: ApprovalGroup | null; group_label: string | null
  resource_type: ApprovalResourceType | null; quantity: number | null; amount: number | null; due_date: string | null; level: ApprovalLevel | null
  content: string; requester: ApprovalPerson; team_name: string | null; status: ApprovalStatus; status_label: string; current_step: number
  category_name: string | null; parent_code: string | null; step_key: string
  step_label: string; round: number; rejected_step: number | null; sent_at: string; closed_at: string | null; version: number; file_count: number
  already_paid: boolean; signer: ApprovalSigner | null
}
export type ApprovalRequestDetail = ApprovalRequest & {
  files: ApprovalFile[]; decisions: ApprovalDecision[]; actors: ApprovalPerson[]; can_decide: boolean; can_resubmit: boolean; can_cancel: boolean; can_delete: boolean
  my_decision: ApprovalDecision | null; blocked_by_other_step: boolean; sla_used_minutes: number; sla_limit_minutes: number; next_reminder_at: string | null
  can_return: boolean; can_refuse: boolean; can_add_quote: boolean; can_pay: boolean; step_labels: string[]; step_actors?: ApprovalPerson[][]; step_skips?: (string | null)[]; step_started_at?: string | null
  category: ApprovalCategory | null; parent: ApprovalLinked | null; payments: ApprovalLinked[]; quotes: ApprovalQuote[]; max_quotes: number; voucher_no: string; paid_amount?: number | null
  fund?: (ApprovalFund & { root: boolean }) | null; source_fund?: { uuid: string; name: string } | null; fund_choices?: ApprovalFund[]
  /** ADR-0204: the newest tạm ứng the app made for this purchase, and the purchase a tạm ứng was made for. */
  advance?: { uuid: string; code: string; amount: number; status: ApprovalStatus; can_open: boolean } | null; advance_for?: { uuid: string; code: string; can_open: boolean } | null; can_request_advance?: boolean
  /** ADR-0207: purchases only; empty on older requests. */
  recipient?: ApprovalPerson | null; beneficiary_name?: string | null; has_vat?: boolean | null
  /** ADR-0208: the paid amount differs from the approved one. `difference` is paid minus approved. */
  mismatch?: { pending: boolean; reason: string; difference: number; by: ApprovalPerson | null } | null; mismatch_return_note?: string | null
  /** ADR-0210: this request belongs to a khoản định kỳ. */
  repeat?: ApprovalRepeat | null
}
export type ApprovalRepeat = 'month' | 'year'
export type ApprovalRecurring = { uuid: string; title: string; period: ApprovalRepeat; amount: number; next_due: string; requester: ApprovalPerson; can_stop: boolean }
export type ApprovalCategory = { uuid: string; name: string; buyer: ApprovalPerson | null; is_active: boolean }
export type ApprovalLinked = { uuid: string; code: string; title: string; amount: number | null; status: ApprovalStatus; status_label: string }
export type ApprovalQuote = { uuid: string; vendor: string; description: string; price: number; file: ApprovalFile | null; chosen: boolean }
export type ApprovalRouteStep = { step: number; key: string; label: string; people: ApprovalPerson[]; skipped: boolean }
export type ApprovalFormOptions = {
  creatable?: ApprovalKind[]; signer_options?: ApprovalSigner[]; limits?: Record<string, number>; funds?: ApprovalFund[]
  /** ADR-0203: kinds whose fund the creator chooses, with the funds they may choose. */
  create_fund_choices?: Partial<Record<ApprovalKind, ApprovalFund[]>>
  resource_types: ApprovalResourceType[]; route: ApprovalRouteStep[]; missing: string[]
  routes: Record<string, ApprovalRouteStep[]>; missing_by_kind: Record<string, string[]>; categories: ApprovalCategory[]; payable: ApprovalLinked[]; pending_lock: number
  me: ApprovalPerson; teams: { uuid: string; name: string }[]; team_uuid: string | null
  team_name: string | null; stock_connected: boolean; can_view_archive: boolean; can_view_report?: boolean; can_view_funds?: boolean; /** Not only the funds they keep. */ sees_all_funds?: boolean; can_manage_settings: boolean; can_delegate: boolean; todo_count: number; sees_others: boolean
  // 27/11: a step nobody can decide gets a picker; anyone working may be picked, never the creator
  missing_steps_by_kind: Record<string, { key: string; label: string; text: string }[]>; stand_in_people: { uuid: string; code: string; name: string }[]
  /** User 01/12/2026: Đề nghị thanh toán picks the people of each position of Cài đặt (not the Leader or CEO). */
  payment_rows?: { row: string; label: string; skipped: boolean; most: number; people: { uuid: string; code: string; name: string }[] }[]
}
/** ADR-0211: Tổng chi of a month and Chi trong tuần. */
export type ApprovalSpentGroup = { key: string; label: string; count: number; total: number; prepaid: number; mismatched: number }
export type ApprovalTotals = { month: string; count: number; total: number; by_requester: ApprovalSpentGroup[]; by_kind: ApprovalSpentGroup[]; by_beneficiary: ApprovalSpentGroup[] }
export type ApprovalWeek = {
  week: string; from: string; to: string; total: number
  results: { uuid: string; date: string; code: string; kind_label: string; requester: string; team: string | null; fund: string | null; has_vat: boolean | null; amount: number }[]
}
export type ApprovalArchive = {
  summary: { by_kind: { kind: ApprovalKind; label: string; count: number; amount: number | null }[]; by_group: { group: ApprovalGroup; label: string; count: number; amount: number | null }[]; resources: { code: string; name: string; quantity: number }[]; years: number[] }
  calendar: { key: number; count: number; tone: 'ok' | 'open' | 'bad' }[]; results: ApprovalRequest[]; truncated: boolean
}
export type ApprovalPositions = {
  treasurers: ApprovalPerson[]; payment_accountant: ApprovalPerson | null; chief_accountant: ApprovalPerson | null; assistants: ApprovalPerson[]
  general_accountant: ApprovalPerson | null; purchase_head: ApprovalPerson | null; director: ApprovalPerson | null; hr_buyer: ApprovalPerson | null
  ceo: ApprovalPerson[]; candidates: ApprovalPerson[]; accountant_candidates: ApprovalPerson[]
  /** A request of the old flows (purchase, payment, legacy) can still move, so their settings are still needed. */
  old_flow_open: boolean; delegation: { day: string; delegate: ApprovalPerson } | null
}

// ADR-0161: Quản trị hệ thống — permission matrix (rows = rights, columns = rank / job title / extra roles).
export type CatalogRow = { module: string; code: string; label: string; hint: string; sensitive: boolean; also?: string }
export type MatrixRole = { key: string; label: string; kind: 'rank' | 'title' | 'extra'; version: number; members: number; cells: string[] }
export type MatrixData = { adopted: boolean; modules: string[]; rows: CatalogRow[]; hidden_count: number; roles: MatrixRole[]; locked: { role_key: string; code: string }[] }
export type AdminOverview = { working: number; active_accounts: number; teams: number; roles: number; last_change: { at: string; actor_name: string } | null }
export type RoleMember = { employee_uuid: string; employee_code: string; display_name: string; team_name: string | null; via: 'profile' | 'extra' }
export type PermissionGrant = {
  uuid: string
  employee: { uuid: string; employee_code: string; display_name: string; team_name: string }
  code: string
  label: string
  module: string
  expires_on: string | null
  note: string
  status: 'active' | 'expired' | 'revoked'
  granted_by: string
  created_at: string
  revoked_at: string | null
}
