import { useEffect, useState } from 'react'
import { request } from '../api'
import { SourcePanel } from './connections/ConnectionTiles'
import { PosGuide, PosKeyDialog } from './PosKeyDialog'

// ADR-0109 (user 26/11): LadiPage sits in "Doanh số" next to Webcake, for every Team. Same URL and Team key as
// Webcake; orders go to the person whose Ads code the customer's form carries. Each page shows its orders and
// sales of the day, per person.
type Person = { employee_uuid: string; code: string; name: string; orders: number; sales: string | null }
type Page = { page_id: string; host: string; path: string; last_order_at: string | null; state: 'active' | 'quiet' | 'attention'; orders: number; sales: string | null; pending: number; shop?: string; shop_key?: string; people: Person[]; pos?: { ads: string; amount: string; currency: string; product: string; time: string; old: boolean; known?: boolean; ad_ref?: boolean } }
type Data = { date: string; pages: Page[]; orders: number; sales: string | null; last_order_at: string | null; pos?: { shops: number; errors: number } }

export const ladipagePath = '/api/v1/crm/webcake/manage/ladipage/'
const money = (v: string | null) => v == null ? '—' : Math.round(Number(v)).toLocaleString('vi-VN')
const hm = (s: string | null) => s ? new Date(s).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' }) : '—'
const STATE = { active: 'Đang nhận đơn', quiet: 'Im lặng 3 ngày', attention: 'Cần kiểm tra' }

export function LadiPagePanel({ team, canConfigure, onGetKey }: { team: string; canConfigure: boolean; onGetKey: () => void }) {
  const [data, setData] = useState<Data | null>(null), [error, setError] = useState(''), [open, setOpen] = useState(''), [guide, setGuide] = useState(false), [posKey, setPosKey] = useState(false), [revision, setRevision] = useState(0)
  useEffect(() => {
    const c = new AbortController(); setError(''); setData(null)
    request<Data>(`${ladipagePath}?${new URLSearchParams({ team })}`, { signal: c.signal }).then(setData)
      .catch(e => { if (!c.signal.aborted) setError(e instanceof Error ? e.message : 'Không tải được page LadiPage.') })
    return () => c.abort()
  }, [team, revision])
  const pages = Array.isArray(data?.pages) ? data.pages : []
  // ADR-0111 (28/11): pages without a LadiPage link slot are read from Pancake POS.
  const pos = data?.pos
  const actions = canConfigure ? <><button onClick={() => setGuide(true)}>Cách nối POS</button><button className="crm-primary" onClick={() => setPosKey(true)}>Khóa POS{pos && pos.errors > 0 && <span className="pos-dot" role="img" aria-label={`${pos.errors} shop lỗi`} />}</button></> : undefined
  return <SourcePanel kit="auto" kind="ladipage" title="LadiPage" subtitle={`${pages.length} page${pos?.shops ? ` · ${pos.shops} shop POS` : ''} · đơn gần nhất ${hm(data?.last_order_at ?? null)}`} actions={actions}>
    {error && <p role="alert" className="crm-error">{error}</p>}
    {!data && !error ? <p role="status">Đang tải page…</p> : data && <>
      <div className="table-wrap"><table className="wc-tree lp-table" aria-label="Page LadiPage">
        <thead><tr><th>Page</th><th>Shop</th><th>Nhân sự</th><th className="lp-num">Đơn hôm nay</th><th className="lp-num">Doanh số hôm nay</th><th>Lần cuối nhận đơn</th><th>Trạng thái</th></tr></thead>
        {pages.map(p => { const on = open === p.page_id; return <tbody key={p.page_id}>
          <tr className="wc-page-row lp-page" onClick={() => setOpen(on ? '' : p.page_id)}>
            <td><button className="wc-toggle" aria-expanded={on} onClick={e => { e.stopPropagation(); setOpen(on ? '' : p.page_id) }}><strong>{p.host}</strong></button><a href={`https://${p.host}${p.path}`} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}>{p.path}</a></td>
            <td>{p.shop ? <>{p.shop}{p.shop_key && <small className="wc-muted"> · khóa …{p.shop_key}</small>}</> : <span className="wc-muted">Gửi thẳng</span>}</td>
            <td>{p.people.length ? p.people.map(e => e.code).join(', ') : p.pos?.known ? <>{p.pos.ads}<small className="wc-muted"> · đơn gần nhất</small></> : p.pos ? <span className="pos-warn">⚠ {p.pos.ads ? `${p.pos.ads} không phải mã nhân sự` : 'chưa có mã'}</span> : <span className="wc-muted">—</span>}</td>
            <td className="lp-num">{p.orders}</td><td className="lp-num">{money(p.sales)}</td><td>{hm(p.last_order_at)}</td>
            <td><span className={`wc-state ${p.state === 'active' ? 'active' : 'attention'}`}>{STATE[p.state]}</span>{p.pending > 0 && <small>{p.pending} đơn chờ</small>}</td></tr>
          {on && (p.people.length ? p.people.map(e => <tr key={e.employee_uuid} className="lp-person"><td>{e.code}<span className="wc-muted"> · {e.name}</span></td><td /><td /><td className="lp-num">{e.orders} đơn</td><td className="lp-num">{money(e.sales)}</td><td /><td /></tr>)
            : <tr className="lp-person"><td colSpan={7} className="wc-muted">Chưa có đơn hôm nay</td></tr>)}
          {on && p.pos && <tr className="lp-person lp-pos"><td colSpan={7}>Đơn gần nhất trong POS ({hm(p.pos.time)}): {p.pos.known ? <>mã <b>{p.pos.ads}</b></> : <span className="pos-warn">⚠ {p.pos.ads ? `${p.pos.ads} không phải mã nhân sự` : 'chưa có mã'} → vào Cần kiểm tra{p.pos.ad_ref ? ', có gợi ý người theo quảng cáo' : ''}</span>}
            {' · '}{p.pos.amount ? `${Number(p.pos.amount).toLocaleString('vi-VN')} ${p.pos.currency}` : 'chưa đọc được tiền'}{p.pos.product && ` · ${p.pos.product}`}
            {p.pos.old && <span className="wc-muted"> · đơn cũ, không tính</span>}</td></tr>}
        </tbody> })}
        {pages.length > 0 && <tbody><tr className="lp-total"><th scope="row">Tổng</th><td /><td /><td className="lp-num">{data.orders}</td><td className="lp-num">{money(data.sales)}</td><td /><td /></tr></tbody>}
      </table></div>
      {!pages.length && <div className="wc-empty">Chưa có page</div>}
    </>}
    {guide && <PosGuide onClose={() => setGuide(false)} onKey={() => setPosKey(true)} onGetKey={onGetKey} />}
    {posKey && <PosKeyDialog team={team} onClose={() => { setPosKey(false); setRevision(v => v + 1) }} onChanged={() => setRevision(v => v + 1)} />}
  </SourcePanel>
}
