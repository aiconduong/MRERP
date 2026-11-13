import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'

export function ReportHorizontalScroll({ target }: { target: RefObject<HTMLDivElement | null> }) {
  const [scroll, setScroll] = useState({ left: 0, max: 0, ratio: 1 })
  const frame = useRef<number | null>(null)
  useEffect(() => {
    const el = target.current
    if (!el) return
    const measure = () => { frame.current = null; setScroll({ left: el.scrollLeft, max: Math.max(0, el.scrollWidth - el.clientWidth), ratio: el.clientWidth / Math.max(1, el.scrollWidth) }) }
    const schedule = () => { if (frame.current == null) frame.current = requestAnimationFrame(measure) }
    const resize = new ResizeObserver(schedule); resize.observe(el); if (el.firstElementChild) resize.observe(el.firstElementChild)
    el.addEventListener('scroll', schedule, { passive: true }); measure()
    return () => { resize.disconnect(); el.removeEventListener('scroll', schedule); if (frame.current != null) cancelAnimationFrame(frame.current) }
  }, [target])
  return <div className="report-horizontal-scroll" hidden={scroll.max <= 0} style={{ '--report-scroll-thumb': `${Math.max(5, scroll.ratio * 100)}%` } as CSSProperties}><input type="range" aria-label="Kéo ngang bảng báo cáo" min={0} max={Math.ceil(scroll.max)} value={Math.min(scroll.max, scroll.left)} onChange={e => { target.current?.scrollTo({ left: Number(e.target.value) }) }}/></div>
}
