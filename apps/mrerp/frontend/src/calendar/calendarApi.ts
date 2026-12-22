import { request } from '../api'
import { docsApi } from '../docs/api'
import type { CalendarEvent, CalendarPerson, CalendarType, EventBody, RsvpStatus } from './types'
import { normalizeEvent } from './calendarUtils'

const base = '/api/v1/calendar'
const one = async (promise: Promise<CalendarEvent>) => normalizeEvent(await promise)
const list = async (promise: Promise<CalendarEvent[]>) => { const rows = await promise; return Array.isArray(rows) ? rows.map(normalizeEvent) : [] }

/** REST paths of the Calendar contract (ADR-0145). Errors come back as the app's Error with the server message. */
export const calendarApi = {
  types: () => request<CalendarType[]>(`${base}/types/`),
  createType: (name: string, color: string) => request<CalendarType>(`${base}/types/`, { method: 'POST', body: JSON.stringify({ name, color }) }),
  updateType: (id: string, patch: Partial<Pick<CalendarType, 'name' | 'color'>>) => request<CalendarType>(`${base}/types/${id}/`, { method: 'PUT', body: JSON.stringify(patch) }),
  deleteType: (id: string) => request<void>(`${base}/types/${id}/`, { method: 'DELETE' }),
  people: () => request<CalendarPerson[]>(`${base}/people/`),
  events: (from: string, to: string) => list(request<CalendarEvent[]>(`${base}/events/?${new URLSearchParams({ from, to })}`)),
  event: (id: string) => one(request<CalendarEvent>(`${base}/events/${id}/`)),
  create: (body: EventBody) => one(request<CalendarEvent>(`${base}/events/`, { method: 'POST', body: JSON.stringify(body) })),
  update: (id: string, body: EventBody) => one(request<CalendarEvent>(`${base}/events/${id}/`, { method: 'PUT', body: JSON.stringify(body) })),
  remove: (id: string) => request<void>(`${base}/events/${id}/`, { method: 'DELETE' }),
  respond: (id: string, status: RsvpStatus) => one(request<CalendarEvent>(`${base}/events/${id}/respond/`, { method: 'POST', body: JSON.stringify({ status }) })),
  upload: (id: string, files: File[]) => {
    const form = new FormData()
    files.forEach(file => form.append('files', file))
    return one(request<CalendarEvent>(`${base}/events/${id}/attachments/`, { method: 'POST', body: form }))
  },
  /** Documents from Tài liệu (ADR-0152) the actor can open, not archived. */
  documents: async (): Promise<{ uuid: string; title: string }[]> => (await docsApi.docs({ filter: 'all' })).map(doc => ({ uuid: doc.id, title: doc.title })),
}
