import { useEffect, useRef, useState } from 'react'
import { request } from '../api'
import './connection-search.css'
import { cx } from '../ui/tw'
import { control } from '../ui/kit'
import { kitRoot } from './ops-ui'

// ADR-0116: one search box for the Team on screen (accounts, IDs, pages, people). Picking a result opens its tab and
// source and highlights the row; the rest of the screen is unchanged.
export type SearchHit = { group: 'account' | 'page' | 'person'; tab: 'sales' | 'cpqc'; source: string; key: string; title: string; detail: string }
const GROUP = { account: 'Tài khoản quảng cáo', page: 'Page', person: 'Nhân sự' } as const
const WHERE: Record<string, string> = { facebook: 'CPQC · Facebook', google: 'CPQC · Google', webcake: 'Doanh số · Webcake', ladipage: 'Doanh số · LadiPage' }
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase()

function Marked({ text, q }: { text: string; q: string }) {
  const i = fold(text).indexOf(fold(q.trim()))
  if (!q.trim() || i < 0) return <>{text}</>
  const n = q.trim().length
  return <>{text.slice(0, i)}<mark className="rounded-sm bg-warning-transparent px-px text-inherit">{text.slice(i, i + n)}</mark>{text.slice(i + n)}</>
}

export function ConnectionSearch({ team, onPick }: { team: string; onPick: (hit: SearchHit) => void }) {
  const [q, setQ] = useState(''), [hits, setHits] = useState<SearchHit[] | null>(null), [open, setOpen] = useState(false)
  const [cursor, setCursor] = useState(0), [error, setError] = useState(''), [armed, setArmed] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { setQ(''); setHits(null); setOpen(false) }, [team])
  useEffect(() => {
    const term = q.trim()
    if (term.length < 2) { setHits(null); setError(''); return }
    const c = new AbortController()
    const t = window.setTimeout(() => {
      request<{ results: SearchHit[] }>(`/api/v1/crm/connections/search/?${new URLSearchParams({ team, q: term })}`, { signal: c.signal })
        .then(r => { setHits(Array.isArray(r?.results) ? r.results : []); setCursor(0); setError('') })
        .catch(e => { if (!c.signal.aborted) setError(e instanceof Error ? e.message : 'Chưa tìm được.') })
    }, 200)
    return () => { window.clearTimeout(t); c.abort() }
  }, [q, team])
  useEffect(() => {
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])
  const choose = (hit: SearchHit) => { setOpen(false); onPick(hit) }
  const shown = open && q.trim().length >= 2
  let group = ''
  return <div {...kitRoot} className="tw cs-search relative w-[340px] max-w-full self-center max-md:order-3 max-md:w-full max-md:flex-[1_1_100%]" ref={box} role="search">
    <svg className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
    {/* Prod 28/11: the browser filled the saved login here. A read-only field is never autofilled; it opens on the
        user's own focus, and a value that arrives while the box is not focused (autofill) is ignored. */}
    <input className={cx(control, 'pl-9 read-only:bg-surface')} type="search" value={q} placeholder="Tìm tài khoản QC, page, nhân sự…" aria-label="Tìm trong Team" autoComplete="off"
      name="crm-connection-search" data-lpignore="true" data-1p-ignore="true" data-form-type="other" spellCheck={false}
      readOnly={!armed} role="combobox" aria-expanded={shown} aria-controls="cs-results"
      onChange={e => { if (document.activeElement !== e.target) return; setQ(e.target.value); setOpen(true) }}
      onFocus={() => { setArmed(true); setOpen(true) }} onPointerDown={() => setArmed(true)}
      onKeyDown={e => {
        if (e.key === 'Escape') { setOpen(false); return }
        if (!hits?.length) return
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setCursor(c => (c + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length) }
        if (e.key === 'Enter') { e.preventDefault(); choose(hits[cursor]) }
      }}/>
    {shown && <div className="cs-results absolute top-[calc(100%+6px)] right-0 left-0 z-30 max-h-[420px] min-w-[300px] animate-pop-in overflow-auto rounded-xl border border-line bg-surface p-1 shadow-pop max-md:min-w-0" id="cs-results" role="listbox" aria-label="Kết quả tìm">
      {error ? <p className="cs-none px-3 py-3.5 text-[13px] text-danger" role="alert">{error}</p> : hits === null ? <p className="cs-none px-3 py-3.5 text-[13px] text-ink-3">Đang tìm…</p> : !hits.length ? <p className="cs-none px-3 py-3.5 text-[13px] text-ink-3">Không thấy "{q.trim()}" trong Team này.</p>
        : hits.map((h, i) => {
          const head = h.group !== group ? (group = h.group, <h3 key={`g-${h.group}`} className="px-2.5 pt-2.5 pb-1 text-[11px] font-semibold tracking-wider text-ink-3 uppercase">{GROUP[h.group]} · {hits.filter(x => x.group === h.group).length}</h3>) : null
          return [head, <button key={`${h.group}-${h.key}-${i}`} type="button" role="option" aria-selected={i === cursor} className={cx('grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-start gap-x-2.5 gap-y-0.5 rounded-lg px-2.5 py-2 text-left', i === cursor ? 'active bg-primary-transparent' : 'hover:bg-surface-2')}
            onMouseEnter={() => setCursor(i)} onClick={() => choose(h)}>
            <b className="col-start-1 row-start-1 min-w-0 text-[13px] font-semibold [overflow-wrap:anywhere] text-ink"><Marked text={h.title} q={q}/></b><span className="cs-where col-start-2 row-span-2 row-start-1 self-center rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-medium whitespace-nowrap text-ink-2 ring-1 ring-inset ring-line">{WHERE[h.source] ?? h.source}</span><small className="col-start-1 row-start-2 min-w-0 text-xs [overflow-wrap:anywhere] text-ink-3"><Marked text={h.detail} q={q}/></small></button>]
        })}
    </div>}
  </div>
}

// After the tab/source switch, the panel loads; wait for the row that shows the key, then bring it into view.
export function highlightRow(...keys: string[]) {
  const wanted = keys.map(k => k.replace(/^https?:\/\//, '')).filter(Boolean)
  if (!wanted.length) return
  let tries = 0
  const find = () => {
    const rows = [...document.querySelectorAll<HTMLTableRowElement>('main tr')]
    const row = wanted.map(k => rows.find(tr => tr.textContent?.includes(k))).find(Boolean)
    if (row) {
      row.scrollIntoView({ block: 'center', behavior: 'smooth' })
      row.classList.remove('cs-hit'); void row.offsetWidth; row.classList.add('cs-hit')
      window.setTimeout(() => row.classList.remove('cs-hit'), 2600)
    } else if (++tries < 25) window.setTimeout(find, 200)
  }
  window.setTimeout(find, 100)
}
