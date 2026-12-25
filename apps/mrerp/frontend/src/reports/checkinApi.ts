import { request } from '../api'
import type { ReportKind } from './api'
import type { DeskPerson, DeskState } from './deskApi'

// Check-in: one link and a few lines each working day, apart from every report. Its own table and its own deadline.
const B = '/api/v1/reports'
export type CheckinSent = { link: string; text: string; sent_at: string }
export type CheckinDesk = { date: string; state: DeskState; leader: DeskPerson | null; link: string; text: string; sent: CheckinSent | null; history: { date: string; state: DeskState }[] }
export type CheckinRow = { person: DeskPerson; state: DeskState; reminded_at: string | null; sent: CheckinSent | null }
/** What one person has to send. `role`: their position writes the Ads / Test report. */
export type Duty = 'checkin' | ReportKind | 'role'
export type DutyRow = { person: DeskPerson; role: string | null; on: Record<Duty, boolean> }
/** `sections`: the headings a report of that kind must have; empty means people write freely. */
export type ReportSettings = { rows: DutyRow[]; sections: Record<ReportKind, string[]> }

const send = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) })
export const checkinApi = {
  mine: (date: string) => request<CheckinDesk>(`${B}/checkin/?date=${date}`),
  send: (date: string, link: string, text: string) => request<CheckinDesk>(`${B}/checkin/?date=${date}`, send('POST', { link, text })),
  team: (date: string) => request<{ rows: CheckinRow[] }>(`${B}/checkin/team/?date=${date}`),
  remind: (date: string, ids: string[]) => request<{ rows: CheckinRow[] }>(`${B}/checkin/team/remind/?date=${date}`, send('POST', { ids })),
  settings: () => request<ReportSettings>(`${B}/settings/`),
  duty: (ids: string[], duty: Duty, on: boolean) => request<ReportSettings>(`${B}/settings/duty/`, send('PUT', { ids, duty, on })),
  sections: (kind: ReportKind, sections: string[]) => request<ReportSettings>(`${B}/settings/sections/`, send('PUT', { kind, sections })),
}
