// ADR-0213: what a person has open (screen, tab, filters) comes back after a page reload (F5), and only then.
import { useEffect, useRef, useState } from 'react'

const PREFIX = 'erp-kept:'
/** Storage can be blocked (private windows): then nothing is kept and the app opens as usual. */
const quietly = <T,>(run: () => T): T | undefined => { try { return run() } catch { return undefined } }
const reloaded = quietly(() => (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'reload')
if (!reloaded) quietly(() => { for (const key of Object.keys(window.sessionStorage)) if (key.startsWith(PREFIX)) window.sessionStorage.removeItem(key) })

/** `who`: the employee uuid, so another person in the same tab never gets these values. */
export const readKept = (who: string, key: string): unknown => who ? quietly(() => JSON.parse(window.sessionStorage.getItem(`${PREFIX}${who}:${key}`) ?? 'null')) ?? undefined : undefined
export const writeKept = (who: string, key: string, value: unknown) => { if (who) quietly(() => window.sessionStorage.setItem(`${PREFIX}${who}:${key}`, JSON.stringify(value))) }
export const dropKept = (who: string, key: string) => { quietly(() => window.sessionStorage.removeItem(`${PREFIX}${who}:${key}`)) }

export const oneOf = (...allowed: unknown[]) => (value: unknown) => allowed.includes(value)
export const isText = (value: unknown) => typeof value === 'string'

/** useState whose value survives F5. Leaving the screen (unmount) forgets it; F5 runs no cleanup, so the value is still there.
 *  It is written only when set, never on render: a day equal to `fallback()` (today) is not kept, so F5 after midnight opens the new day. */
export function useKept<T>(who: string, key: string, fallback: () => T, valid: (value: unknown) => boolean) {
  const kept = useRef<T | undefined>(undefined)
  const [value, setValue] = useState<T>(() => { const old = readKept(who, key); return old !== undefined && valid(old) ? old as T : fallback() })
  // Runs again right after the cleanup in StrictMode, so the restored value is put back.
  useEffect(() => {
    const old = readKept(who, key)
    if (kept.current === undefined && old !== undefined && valid(old)) kept.current = old as T
    if (kept.current !== undefined) writeKept(who, key, kept.current)
    return () => dropKept(who, key)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [who, key])
  const set = (next: T, usual: T = fallback()) => {
    setValue(next)
    kept.current = next === usual ? undefined : next
    if (kept.current === undefined) dropKept(who, key); else writeKept(who, key, next)
  }
  return [value, set] as const
}
