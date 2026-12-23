import { useCallback, useEffect, useState } from 'react'
import { request } from '../api'
import { inAppBrowser, isIos, isMobile } from '../clock/api'
import type { Session } from '../types'
import type { PushGroup } from './PushSettings'

/** ADR-0184. `off` can be switched on here; the others say why this phone cannot. */
export type PushState = 'loading' | 'on' | 'off' | 'blocked' | 'homescreen' | 'unsupported'

const P = '/api/v1/settings/me/push/'
const post = (path: string, body: unknown) => request<unknown>(`${P}${path}`, { method: 'POST', body: JSON.stringify(body) })
/** Whose notifications this phone was switched on for, and until when "Để sau" hides the question. */
const OWNER = 'mrerp-push-owner', LATER = 'mrerp-push-later'
const store = { get: (key: string) => { try { return localStorage.getItem(key) } catch { return null } }, set: (key: string, value: string | null) => { try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value) } catch { /* this page only */ } } }

const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
const bytes = (key: string) => Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(key.length / 4) * 4, '=')), (c) => c.charCodeAt(0))
const text = (buffer: ArrayBuffer | null | undefined) => btoa(String.fromCharCode(...new Uint8Array(buffer ?? new ArrayBuffer(0)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

async function current(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.getRegistration('/')
  return registration ? registration.pushManager.getSubscription() : null
}

/** Subscribes with the server's present key and tells the server; safe to repeat. */
async function connect(publicKey: string, owner: string) {
  await navigator.serviceWorker.register('/sw.js')
  const registration = await navigator.serviceWorker.ready
  let subscription = await registration.pushManager.getSubscription()
  if (subscription && text(subscription.options.applicationServerKey) !== publicKey) { await subscription.unsubscribe(); subscription = null }
  subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(publicKey) })
  await post('device/', { endpoint: subscription.endpoint, p256dh: text(subscription.getKey('p256dh')), auth: text(subscription.getKey('auth')) })
  store.set(OWNER, owner)
}

async function disconnect() {
  store.set(OWNER, null)
  const subscription = supported() ? await current() : null
  if (!subscription) return
  await post('device/remove/', { endpoint: subscription.endpoint }).finally(() => subscription.unsubscribe())
}

/** Before signing out: the next person on this phone must not see this person's notifications. Never holds sign-out up. */
export async function forgetPhone() {
  const owner = store.get(OWNER)
  if (!owner) return
  await Promise.race([disconnect().catch(() => undefined), new Promise((done) => setTimeout(done, 3000))])
  store.set(OWNER, owner) // the same person signing in again gets them back without being asked
}

export function usePush(session: Session) {
  const owner = session.employee_uuid ?? ''
  const phone = isMobile() && !session.view_as && !!owner
  const [state, setState] = useState<PushState>('loading')
  const [key, setKey] = useState('')
  const [groups, setGroups] = useState<PushGroup[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [later, setLater] = useState(() => Number(store.get(LATER) ?? 0) > Date.now())

  useEffect(() => {
    if (!phone) return
    let gone = false
    const done = (next: PushState) => { if (!gone) setState(next) }
    void (async () => {
      try {
        const data = await request<{ public_key: string; groups: PushGroup[] }>(P)
        if (gone) return
        setKey(data.public_key); setGroups(data.groups)
        // An iPhone only offers this to the icon on the home screen (iOS 16.4 and later).
        const icon = (navigator as { standalone?: boolean }).standalone === true
        if (inAppBrowser() || (isIos() && !icon)) return done('homescreen')
        if (!supported()) return done('unsupported')
        if (Notification.permission === 'denied') return done('blocked')
        if (Notification.permission === 'granted' && store.get(OWNER) === owner) {
          try { await connect(data.public_key, owner); return done('on') } catch { return done('off') }
        }
        // Someone else's phone until now (their sign-in ran out): it stops hearing theirs.
        const left = store.get(OWNER) !== owner ? await current() : null
        if (left) { await left.unsubscribe(); store.set(OWNER, null) }
        done('off')
      } catch { /* the server did not answer: say nothing, the next opening tries again */ }
    })()
    return () => { gone = true }
  }, [phone, owner])

  const enable = useCallback(async () => {
    setBusy(true); setError('')
    try {
      // First, while the tap still counts: the phone only asks right after one.
      const answer = await Notification.requestPermission()
      if (answer !== 'granted') { setState(answer === 'denied' ? 'blocked' : 'off'); return }
      await connect(key, owner)
      setState('on')
    } catch { setError('Chưa bật được thông báo. Thử lại sau.') } finally { setBusy(false) }
  }, [key, owner])

  const disable = useCallback(async () => {
    setBusy(true); setError('')
    try { await disconnect() } catch { /* the phone itself has stopped listening */ } finally { setState('off'); setBusy(false) }
  }, [])

  const setGroup = useCallback(async (group: PushGroup, on: boolean) => {
    const before = groups, next = on ? [...groups, group] : groups.filter((item) => item !== group)
    setGroups(next); setBusy(true); setError('')
    try { setGroups((await request<{ groups: PushGroup[] }>(P, { method: 'PUT', body: JSON.stringify({ groups: next }) })).groups) }
    catch { setGroups(before); setError('Chưa lưu được. Thử lại sau.') } finally { setBusy(false) }
  }, [groups])

  const postpone = useCallback(() => { store.set(LATER, String(Date.now() + 7 * 86_400_000)); setLater(true) }, [])
  return { state, groups, busy, error, later, enable, disable, setGroup, postpone }
}
export type Push = ReturnType<typeof usePush>
