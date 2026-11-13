import { useEffect, useState } from 'react'
import { request } from '../api'
import type { StarBalance } from '../types'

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
  return <section>
    {error ? <p role="alert">{error} <button onClick={() => setRevision(v => v + 1)}>Thử lại</button></p> : !data ? <p role="status">Đang tải lịch sử…</p> : <>
      {!data.results.length && <p>Chưa có giao dịch sao.</p>}
      {data.results.map(entry => <article className="store-ledger" key={entry.uuid}><time>{new Date(entry.created_at).toLocaleDateString('vi-VN')}</time><span><strong>{entry.reason}</strong><small>{entry.entry_type_label} · {entry.actor_name}</small></span><b>{entry.amount > 0 ? '+' : ''}{entry.amount}</b></article>)}
      <footer className="store-actions"><button disabled={page === 1} onClick={() => setPage(v => v - 1)}>Trước</button><span>Trang {page} / {Math.max(1, Math.ceil(data.count / 25))}</span><button disabled={!data.next} onClick={() => setPage(v => v + 1)}>Sau</button></footer>
    </>}
  </section>
}
