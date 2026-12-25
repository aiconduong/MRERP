import { lazy, type ComponentType } from 'react'

// A screen that loads when opened. Its file name changes with every release, so a tab opened before a release asks for a
// file that is gone: without this the whole page went blank (25/12/2026). The page then loads itself again, once a minute
// at most, and ADR-0213 brings the person back to the screen they were opening.
const KEY = 'mrerp.screen-reload', AGAIN = 60_000

function Missing() {
  return <div role="alert" className="mx-auto grid max-w-sm justify-items-center gap-3 px-6 py-16 text-center">
    <b className="text-ink">Chưa mở được màn này</b>
    <button type="button" className="primary" onClick={() => window.location.reload()}>Tải lại</button>
  </div>
}

function reloadOnce() {
  if (!navigator.onLine) return false
  try {
    if (Date.now() - Number(sessionStorage.getItem(KEY) ?? 0) < AGAIN) return false
    sessionStorage.setItem(KEY, String(Date.now()))
  } catch { return false } // nothing remembers the reload: ask the person rather than risk a loop
  window.location.reload()
  return true
}

/** `quiet` is for something the person did not open: a failure shows nothing and never reloads what they are doing. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function screen<C extends ComponentType<any>>(load: () => Promise<C>, quiet = false) {
  return lazy<C>(() => load().then(C => ({ default: C }), (): { default: C } | Promise<never> => {
    if (quiet) return { default: (() => null) as unknown as C }
    return reloadOnce() ? new Promise<never>(() => undefined) : { default: Missing as unknown as C }
  }))
}
