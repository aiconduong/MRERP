// Port of recruitment_domain/models.py: one interface per model (row of recruitment_domain_<model>), TextChoices as
// {value: label} constants and get_<field>_display helpers. Meta.ordering is noted on each table; the SQL in the
// other modules keeps it.
import type { TimeStampedModel } from '../people_domain/models.js'

/** recruitment_domain_recruitmentjdcontent */
export interface RecruitmentJDContent extends TimeStampedModel {
  id: number
  document_id: string
  source_url: string
  content: string
}

/** HiringRequest.Status */
export const HiringRequest_Status = {
  draft: 'Bản nháp',
  pending: 'Chờ duyệt',
  approved: 'Đã duyệt',
  rejected: 'Từ chối',
  closed: 'Đã đóng',
} as const

/** recruitment_domain_hiringrequest (Meta.ordering = ["-created_at"]) */
export interface HiringRequest extends TimeStampedModel {
  uuid: string
  team_id: string
  title: string
  jd_document_id: string | null
  jd_url: string
  headcount: number
  justification: string
  utilization_plan: string
  requester_id: string
  status: string
  location: string
  employment_type: string
  description: string
  requirements: string
  benefits: string
  /** DateField: "YYYY-MM-DD" */
  deadline: string | null
  reviewer_id: number | null
  review_note: string
  reviewed_at: string | null
}

/** JobOpening.Status */
export const JobOpening_Status = {
  open: 'Đang tuyển',
  closed: 'Đã đóng',
} as const

/** recruitment_domain_jobopening (Meta.ordering = ["-created_at"]) */
export interface JobOpening extends TimeStampedModel {
  uuid: string
  hiring_request_id: string
  team_id: string
  title: string
  slug: string | null
  published_at: string | null
  closed_at: string | null
  status: string
}

/** recruitment_domain_candidate (Meta.ordering = ["full_name"]) */
export interface Candidate extends TimeStampedModel {
  uuid: string
  full_name: string
  email: string
  phone: string
  source: string
  anonymized_at: string | null
}

/** Application.Stage */
export const Application_Stage = {
  new: 'Mới',
  screening: 'Sàng lọc',
  interview: 'Phỏng vấn',
  hired: 'Đã tuyển',
  rejected: 'Từ chối',
} as const

/** recruitment_domain_application (Meta.ordering = ["-created_at"]; unique (candidate, opening)) */
export interface Application extends TimeStampedModel {
  uuid: string
  candidate_id: string
  opening_id: string
  stage: string
  created_by_id: number | null
  converted_employee_id: string | null
  retention_until: string | null
  version: number
  introduction: string
  interview_at: string | null
  interviewer_name: string
  recruiter_note: string
  consent_at: string | null
}

/** ApplicationTransition stage choices: Application.Stage plus the removed offer stage (history stays readable). */
export const ApplicationTransition_Stage = { ...Application_Stage, offer: 'Đề nghị (trước đây)' } as const

/** recruitment_domain_applicationtransition (Meta.ordering = ["created_at"]) */
export interface ApplicationTransition {
  uuid: string
  application_id: string
  from_stage: string
  to_stage: string
  note: string
  actor_id: number
  created_at: string
}

/** recruitment_domain_candidateattachment (Meta.ordering = ["created_at"]) */
export interface CandidateAttachment extends TimeStampedModel {
  uuid: string
  application_id: string
  original_name: string
  storage_key: string
  content_type: string
  size: number
  uploaded_by_id: number | null
}

/** Model.get_FOO_display(): the label, or the stored value when it is not a choice. */
const display = (choices: Record<string, string>, value: string): string =>
  Object.prototype.hasOwnProperty.call(choices, value) ? choices[value] : value

export const HiringRequest_get_status_display = (item: Pick<HiringRequest, 'status'>) => display(HiringRequest_Status, item.status)
export const JobOpening_get_status_display = (item: Pick<JobOpening, 'status'>) => display(JobOpening_Status, item.status)
export const Application_get_stage_display = (item: Pick<Application, 'stage'>) => display(Application_Stage, item.stage)
export const ApplicationTransition_get_to_stage_display = (item: Pick<ApplicationTransition, 'to_stage'>) =>
  display(ApplicationTransition_Stage, item.to_stage)
export const ApplicationTransition_get_from_stage_display = (item: Pick<ApplicationTransition, 'from_stage'>) =>
  display(ApplicationTransition_Stage, item.from_stage)

/** The documents_domain_document columns recruitment reads (JD source). */
export interface JDDocument {
  uuid: string
  title: string
  external_url: string
  category: string
  scope: string
  archived_at: string | null
  owner_id: string
}
