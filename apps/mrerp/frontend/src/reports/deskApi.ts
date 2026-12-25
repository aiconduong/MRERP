import { request } from '../api'
import type { TbTask } from '../taskboard/types'
import type { ReportFile, ReportKind, TaskRepeat } from './api'

// Every person owes a report each day, week and month, to the Leader of their Team. Its checklist is their work in Quản lý
// Task, so a task is written once: ticked here, it is Hoàn thành there.
const B = '/api/v1/reports'
/** `off`: away the whole period. `none`: reports were not asked for yet, or not from this person. */
export type DeskState = 'due' | 'missing' | 'sent' | 'late' | 'off' | 'none'
export const notOwed = (s: DeskState) => s === 'off' || s === 'none'
/** A week or month shows repeating work once: how many of its days it was done. */
export type Times = { done: number; total: number }
export type DeskTask = TbTask & { repeat?: TaskRepeat | null; times?: Times }
export type DeskPeriod = { kind: ReportKind; start: string; state: DeskState; due_at: string; sent_at: string | null; done: number; total: number }
export type DeskPerson = { id: string; full_name: string; username: string; position: string }
export type SentTask = { id: string; title: string; done: boolean; review?: boolean; from?: string | null; late?: boolean; times?: Times }
/** 'list': ticks from Quản lý Task. 'text': the person writes freely; only work others gave them stays a tick list. */
export type DeskMode = 'list' | 'text'
/** One heading the Leader asks for and what was written under it. */
export type Part = { title: string; text: string }
export type SentReport = { parts?: Part[]; mode: DeskMode; text: string; tasks: SentTask[]; next: string[]; issues: string; files: ReportFile[]; sent_at: string }
export type Desk = {
  period: DeskPeriod; current: Record<ReportKind, DeskPeriod>; history: DeskPeriod[]; leader: DeskPerson | null; also: DeskPerson[]
  /** False once the writer took the Leader out. `must`: the kinds this person has to send. */
  to_leader?: boolean; must?: ReportKind[]
  /** Set when the Leader chose headings: the form is made of them. */
  parts?: Part[]
  work: DeskTask[]; next: DeskTask[]; due_date: string; next_date: string; mode: DeskMode; text: string; issues: string; files: ReportFile[]; report: SentReport | null
}
/** `asked`: at work in the period, so the Leader may ask for it even when nobody owes it.
 *  `guest`: not led by the reader, who was added to this one report. `owed`: the Leader ticked it for this person.
 *  `withheld`: sent, but the writer did not send it to the reader. */
export type TeamRow = { person: DeskPerson; state: DeskState; asked: boolean; reminded_at: string | null; history: DeskState[]; report: SentReport | null; guest?: boolean; owed?: boolean; sent_at?: string | null; withheld?: boolean }
export type TeamDesk = { due_at: string; rows: TeamRow[] }
/** What Báo cáo is for this person: send reports, read those of their people, or only some they were added to. */
/** The daily report of an Ads or Test person: pictures and a few lines, owed every working day and read by the Team. */
export type RoleKind = 'ads' | 'test'
export type RolePicture = { uuid: string; url: string }
export type RoleSent = { text: string; pictures: RolePicture[]; sent_at: string }
/** Who reads a report: only the people named at "Gửi cho". `seen_at`: when they opened the report as sent. */
export type RoleRecipient = DeskPerson & { fixed: boolean; seen_at: string | null }
/** `text` / `pictures`: what is being written. `report`: what the recipients read. */
export type RoleDesk = { kind: RoleKind; date: string; state: DeskState; due_at: string; sent_at: string | null; leader: DeskPerson; also: DeskPerson[]; recipients?: RoleRecipient[]; text: string; pictures: RolePicture[]; report: RoleSent | null; history: { date: string; state: DeskState }[] }
export type RoleRow = { person: DeskPerson; state: DeskState; asked: boolean; sent_at: string | null; reminded_at: string | null; report: RoleSent | null; withheld?: boolean }
export type RoleTeam = { due_at: string; rows: RoleRow[] }
/** `kinds`: the Ads / Test reports this person writes. `team_kinds`: those their people write. `optional`: day / week / month are owed by nobody. */
export type DeskRole = { count: number; owes: boolean; leads: boolean; reads: boolean; kinds?: RoleKind[]; team_kinds?: RoleKind[]; optional?: boolean
  /** What the Leader asks of this person besides Ads / Test; absent = everything, as before. */
  duties?: ReportKind[]; checkin?: { writes: boolean; due: boolean }; settings?: boolean }

const send = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) })
const at = (kind: ReportKind, date: string) => `?kind=${kind}&date=${date}`
const on = (kind: RoleKind, date: string) => `?kind=${kind}&date=${date}`
export const roleApi = {
  mine: (kind: RoleKind, date: string) => request<RoleDesk>(`${B}/role/${on(kind, date)}`),
  save: (kind: RoleKind, date: string, text: string) => request<RoleDesk>(`${B}/role/${on(kind, date)}`, send('PUT', { text })),
  attach: (kind: RoleKind, date: string, files: File[]) => {
    const form = new FormData()
    files.forEach((x) => form.append('files', x))
    return request<RoleDesk>(`${B}/role/pictures/${on(kind, date)}`, { method: 'POST', body: form })
  },
  detach: (id: string) => request<unknown>(`${B}/role/pictures/${id}/`, { method: 'DELETE' }),
  send: (kind: RoleKind, date: string, text: string, pictures: string[]) => request<RoleDesk>(`${B}/role/send/${on(kind, date)}`, send('POST', { text, pictures })),
  /** The people added at "Gửi cho": kept for the following days until removed. */
  also: (kind: RoleKind, ids: string[], to_leader: boolean) => request<RoleDesk>(`${B}/role/also/?kind=${kind}`, send('PUT', { ids, to_leader })),
  team: (kind: RoleKind, date: string) => request<RoleTeam>(`${B}/role/team/${on(kind, date)}`),
  remind: (kind: RoleKind, date: string, ids: string[]) => request<RoleTeam>(`${B}/role/team/remind/${on(kind, date)}`, send('POST', { ids })),
}
export const deskApi = {
  role: () => request<DeskRole>(`${B}/due/`),
  open: (id: string) => request<{ mine: boolean; kind: ReportKind; start: string; person_id: string }>(`${B}/open/${id}/`),
  mine: (kind: ReportKind, date: string) => request<Desk>(`${B}/mine/${at(kind, date)}`),
  save: (kind: ReportKind, date: string, body: { parts?: Part[]; mode?: DeskMode; text?: string; issues?: string; also?: string[]; to_leader?: boolean }) => request<Desk>(`${B}/mine/${at(kind, date)}`, send('PUT', body)),
  attach: (kind: ReportKind, date: string, files: File[]) => {
    const form = new FormData()
    files.forEach((x) => form.append('files', x))
    return request<Desk>(`${B}/mine/files/${at(kind, date)}`, { method: 'POST', body: form })
  },
  detach: (kind: ReportKind, date: string, id: string) => request<Desk>(`${B}/mine/files/${id}/${at(kind, date)}`, { method: 'DELETE' }),
  send: (kind: ReportKind, date: string) => request<Desk>(`${B}/mine/send/${at(kind, date)}`, { method: 'POST' }),
  repeat: (id: string, repeat: TaskRepeat | null) => request<unknown>(`/api/v1/taskboard/tasks/${id}/repeat/`, send('PUT', { repeat })),
  team: (kind: ReportKind, date: string) => request<TeamDesk>(`${B}/team/${at(kind, date)}`),
  remind: (kind: ReportKind, date: string, ids: string[]) => request<TeamDesk>(`${B}/team/remind/${at(kind, date)}`, send('POST', { ids })),
}
