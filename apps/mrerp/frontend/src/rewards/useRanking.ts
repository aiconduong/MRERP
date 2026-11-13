import { useEffect, useRef, useState } from 'react'
import { request } from '../api'

type Snapshot<T> = { data: T | null; updated_at: string | null; revision: number; pending: boolean; stale: boolean }
type View<T> = { data: T | null; error: string; status: string; busy: boolean }

/** Poll ERP snapshots. Only an initial cache miss or the refresh button reads the source. */
export function useRanking<T>(liveUrl: string | null, snapshotUrl: string | null) {
  const scope = `${liveUrl}\n${snapshotUrl}`
  const [state, setState] = useState<View<T> & { scope: string }>({ scope, data: null, error: '', status: '', busy: false })
  const visible: View<T> = state.scope === scope ? state : { data: null, error: '', status: '', busy: false }
  const refreshRef = useRef<() => void>(() => {})
  useEffect(() => {
    let active = true, sequence = 0, running = false, initialRead = false
    let value: T | null = null, lastSnapshot = '', manualFence: string | null = null
    let controller: AbortController | null = null
    if (!liveUrl) return
    const update = (changes: Partial<View<T>>) => setState(previous => ({
      ...(previous.scope === scope ? previous : { data: null, error: '', status: '', busy: false }), ...changes, scope,
    }))
    const load = async (manual = false) => {
      if (!active || (!manual && (running || document.hidden))) return
      controller?.abort()
      controller = new AbortController()
      const currentController = controller, signal = controller.signal, current = ++sequence
      const valid = () => active && current === sequence
      let timedOut = false
      const deadline = window.setTimeout(() => { timedOut = true; currentController.abort() }, 25_000)
      running = true; update({ busy: true })
      try {
        if (manual || !snapshotUrl) {
          const result = await request<T>(liveUrl, { signal })
          if (!valid()) return
          value = result; update({ data: result, error: '', status: '' })
          manualFence = lastSnapshot
        } else {
          const snapshot = await request<Snapshot<T>>(snapshotUrl, { signal })
          if (!valid()) return
          const marker = `${snapshot.revision}:${snapshot.updated_at}`
          lastSnapshot = marker
          if (manualFence === '') manualFence = marker
          if (snapshot.data && (manualFence === null || marker !== manualFence)) {
            value = snapshot.data; update({ data: value }); manualFence = null
          }
          update({ error: snapshot.stale ? 'Đồng bộ chưa thành công. Đang giữ kết quả gần nhất.' : '', status: snapshot.pending ? 'Đang đồng bộ…' : '' })
          if (!value && !initialRead) {
            initialRead = true
            const result = await request<T>(liveUrl, { signal })
            if (!valid()) return
            value = result; update({ data: result }); manualFence = marker
          }
        }
      } catch (e) {
        if (!valid() || (signal.aborted && !timedOut)) return
        const failure = e as Error & { status?: number }
        if (failure.status === 401 || failure.status === 403) { value = null; update({ data: null }) }
        update({ error: timedOut ? 'Kết nối quá lâu. Thử lại.' : failure.message || 'Không tải được bảng xếp hạng.' })
      } finally {
        window.clearTimeout(deadline)
        if (valid()) { running = false; update({ busy: false }) }
      }
    }
    refreshRef.current = () => { void load(true) }
    void load()
    const timer = window.setInterval(() => { void load() }, 30_000)
    const onFocus = () => { if (!document.hidden) void load() }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onFocus)
    return () => {
      active = false; controller?.abort(); refreshRef.current = () => {}
      window.clearInterval(timer)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onFocus)
    }
  }, [liveUrl, snapshotUrl, scope])
  return { ...visible, refresh: () => refreshRef.current() }
}
