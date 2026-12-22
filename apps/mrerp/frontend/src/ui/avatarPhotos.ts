import { useSyncExternalStore } from 'react'
import { request } from '../api'

// ADR-0179: every avatar in the app is the kit's <Avatar>, which looks its person up here by uuid or staff code. One
// small list is read when the app opens, so no screen has to carry picture links in its own data.
type Photos = { photos: { uuid: string; code: string; url: string }[]; removed_reason: string }

let links = new Map<string, string>()
let reason = ''
let readAt = 0
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }

export async function loadAvatarPhotos(): Promise<void> {
  readAt = Date.now()
  const data = await request<Partial<Photos>>('/api/v1/people/avatars/')
  const next = new Map<string, string>()
  for (const photo of data.photos ?? []) { next.set(photo.uuid, photo.url); next.set(photo.code.toLowerCase(), photo.url) }
  links = next
  reason = data.removed_reason ?? ''
  listeners.forEach((listener) => listener())
}
/** Coming back to the tab after a while shows photos changed meanwhile. */
export function refreshAvatarPhotos() { if (document.visibilityState === 'visible' && Date.now() - readAt > 10 * 60_000) loadAvatarPhotos().catch(() => undefined) }

const linkOf = (key?: string) => key ? links.get(key) ?? links.get(key.toLowerCase()) : undefined
export const useAvatarPhoto = (key?: string) => useSyncExternalStore(subscribe, () => linkOf(key))
/** Why HR took my photo down; '' when they did not, or since I set a new one. */
export const useAvatarRemovedReason = () => useSyncExternalStore(subscribe, () => reason)

export const avatarApi = {
  async save(photo: Blob) {
    const form = new FormData(); form.append('file', photo, 'avatar.jpg')
    await request('/api/v1/people/employees/me/avatar/', { method: 'POST', body: form })
    await loadAvatarPhotos()
  },
  async remove() { await request('/api/v1/people/employees/me/avatar/', { method: 'DELETE' }); await loadAvatarPhotos() },
  async takeDown(uuid: string, why: string) {
    await request(`/api/v1/people/employees/${uuid}/avatar/take-down/`, { method: 'POST', body: JSON.stringify({ reason: why }) })
    await loadAvatarPhotos()
  },
}
