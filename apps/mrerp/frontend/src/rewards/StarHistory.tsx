import { useEffect, useState } from 'react'
import { request } from '../api'
import type { StarBalance } from '../types'
import { cx } from '../ui/tw'
import { Button, EmptyState, Notice, Skeleton } from '../ui/kit'

export function StarHistory() {
  const [page, setPage] = useState(1)
  const [revision, setRevision] = useState(0)
  const [data, setData] = useState<{ count: number; next: string | null; results: StarBalance['ledger'] } | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    setData(null); setError('')
    request<{ count: number; next: string | null; results: StarBalance['ledger'] }>(`/api/v1/rewards/stars/history/?page=${page}`)
      .then(value => { if (active) setData(value) }).catch(e => { if (active) setError(e.message) })
    return () => { active = false }
  }, [page, revision])
  const pages = data ? Math.max(1, Math.ceil(data.count / 25)) : 1
  return <section className="grid gap-3">
    {error ? <Notice><span className="flex flex-wrap items-center justify-between gap-2">{error} <Button size="xs" variant="danger-soft" onClick={() => setRevision(v => v + 1)}>Thử lại</Button></span></Notice> : !data ? <div className="grid gap-2" role="status"><span className="sr-only">Đang tải lịch sử…</span>{[0, 1, 2, 3].map(key => <Skeleton key={key} className="h-14 rounded-ctl"/>)}</div> : <>
      {!data.results.length && <EmptyState icon="star" title="Chưa có giao dịch sao."/>}
      {data.results.length > 0 && <div className="overflow-hidden rounded-card border border-line">{data.results.map(entry => <article className="store-ledger flex items-center gap-4 border-b border-line px-4 py-3 last:border-b-0 hover:bg-surface-2" key={entry.uuid}>
        <span className={cx('grid size-9 shrink-0 place-items-center rounded-full text-sm font-semibold', entry.amount > 0 ? 'bg-success-transparent text-success' : 'bg-danger-transparent text-danger')} aria-hidden="true">{entry.amount > 0 ? '+' : '−'}</span>
        <span className="grid min-w-0 flex-1"><strong className="truncate text-sm font-semibold text-ink">{entry.reason}</strong><small className="text-xs text-ink-3">{entry.entry_type_label} · {entry.actor_name && `${entry.actor_name} · `}<time className="tabular-nums">{new Date(entry.created_at).toLocaleDateString('vi-VN')}</time></small></span>
        <b className={cx('shrink-0 text-[15px] font-semibold tabular-nums', entry.amount > 0 ? 'text-success' : 'text-danger')}>{entry.amount > 0 ? '+' : ''}{entry.amount}</b>
      </article>)}</div>}
      <footer className="flex items-center justify-between gap-3"><Button size="sm" disabled={page === 1} onClick={() => setPage(v => v - 1)}>Trước</Button><span className="text-xs text-ink-3 tabular-nums">Trang <b className="font-semibold text-ink-2">{page}</b> / {pages}</span><Button size="sm" disabled={!data.next} onClick={() => setPage(v => v + 1)}>Sau</Button></footer>
    </>}
  </section>
}
