import { request } from '../api'

// ADR-0166: CEO/Admin pause CRM in Quản trị hệ thống. The server refuses everybody else; the screens only say so.
export const CRM_LOCKED = 'CRM tạm khóa'
export type CRMPause = { paused: boolean; blocked: boolean; changed_at?: string | null; changed_by?: string | null }
const path = '/api/v1/people/crm-pause/'
export const crmPause = () => request<CRMPause>(path)
export const setCRMPause = (paused: boolean) => request<CRMPause>(path, { method: 'POST', body: JSON.stringify({ paused }) })
