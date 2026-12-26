import { useCallback, useEffect, useState } from 'react'
import { request } from '../api'
import { Badge, Button, EmptyState, Notice, Skeleton } from '../ui/kit'
import { cx } from '../ui/tw'
import { vnd } from './StarWallets'

export interface FundEntry {
  id: number
  created_at: string
  delta: number
  balance_after: number
  kind: string
  kind_label: string
  note: string
  actor_name: string
  request_code: string | null
  evidence_url?: string | null
}

const vnDateTime = (iso: string) =>
  new Date(iso).toLocaleString('vi-VN', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh',
  })

const message = (e: unknown, fallback: string) => e instanceof Error ? e.message : fallback

/** `api`: the funds of Đổi thưởng, or those of Yêu cầu. */
export function FundLedger({ fundUuid, api = '/api/v1/rewards/funds/' }: { fundUuid: string; api?: string }) {
  const [entries, setEntries] = useState<FundEntry[] | null>(null)
  const [next, setNext] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [loadingMore, setLoadingMore] = useState(false)

  const load = useCallback(async () => {
    setError('')
    setEntries(null)
    try {
      const data = await request<{ entries: FundEntry[]; next: number | null }>(`${api}${fundUuid}/entries/`)
      setEntries(data.entries)
      setNext(data.next)
    } catch (e) {
      setError(message(e, 'Không tải được sổ thu chi.'))
    }
  }, [fundUuid, api])

  useEffect(() => { void load() }, [load])

  const loadMore = async () => {
    if (next === null || loadingMore) return
    setLoadingMore(true)
    setError('')
    try {
      const data = await request<{ entries: FundEntry[]; next: number | null }>(`${api}${fundUuid}/entries/?before=${next}`)
      setEntries(prev => [...(prev ?? []), ...data.entries])
      setNext(data.next)
    } catch (e) {
      setError(message(e, 'Không tải thêm được sổ thu chi.'))
    } finally {
      setLoadingMore(false)
    }
  }

  if (error && !entries) {
    return <Notice><span className="flex flex-wrap items-center justify-between gap-2">{error}<Button size="xs" variant="danger-soft" onClick={() => void load()}>Tải lại</Button></span></Notice>
  }
  if (!entries) {
    return <div className="grid gap-2.5" role="status"><span className="sr-only">Đang tải sổ thu chi…</span><Skeleton className="h-16 rounded-card"/><Skeleton className="h-16 rounded-card"/><Skeleton className="h-16 rounded-card"/></div>
  }
  if (!entries.length) {
    return <EmptyState icon="coins" title="Chưa có khoản thu chi nào."/>
  }

  return <div className="grid min-w-0 gap-3">
    {error && <Notice><span className="flex flex-wrap items-center justify-between gap-2">{error}<Button size="xs" variant="danger-soft" onClick={() => void load()}>Tải lại</Button></span></Notice>}
    <ul className="m-0 grid min-w-0 list-none gap-0 overflow-hidden rounded-card border border-line p-0">
      {entries.map(item => {
        const positive = item.delta > 0
        return <li key={item.id} className="grid min-w-0 gap-1 border-b border-line px-3.5 py-3 last:border-b-0">
          <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <span className="text-[13px] font-semibold text-ink">{item.kind_label}</span>
              {item.request_code && !item.note.startsWith(item.request_code) && <Badge tone="neutral">{item.request_code}</Badge>}
            </div>
            <span className={cx('shrink-0 text-sm font-semibold tabular-nums', positive ? 'text-success' : 'text-danger')}>
              {positive ? `+${vnd(item.delta)}` : vnd(item.delta)}
            </span>
          </div>
          {item.note && <p className="m-0 text-[13px] break-words text-ink-2">{item.note}</p>}
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-xs text-ink-3 tabular-nums">
            <span className="min-w-0 truncate">{[vnDateTime(item.created_at), item.actor_name].filter(Boolean).join(' · ')}</span>
            {item.evidence_url && <a className="font-medium text-primary hover:underline" href={item.evidence_url} target="_blank" rel="noreferrer">Chứng từ</a>}
            <span className={cx('shrink-0', item.balance_after < 0 && 'font-medium text-danger')}>Số dư: {vnd(item.balance_after)}</span>
          </div>
        </li>
      })}
    </ul>
    {next !== null && <div className="flex justify-center">
      <Button size="sm" busy={loadingMore} disabled={loadingMore} onClick={() => void loadMore()}>Xem thêm</Button>
    </div>}
  </div>
}
