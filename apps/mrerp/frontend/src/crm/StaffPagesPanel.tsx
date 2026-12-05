import { useEffect, useMemo, useState } from 'react'
import { request } from '../api'
import { SourceLogo } from '../components/PlatformIcons'
import { SourcePanel } from './connections/ConnectionTiles'
import { OrderOverlay } from './OrderOverlay'
import './staff-pages.css'

// ADR-0139 (user 04/12/2026): "Page theo nhân sự", opened from a person row of the Webcake tree ("Xem page →").
// The tree stays as it is. A page is listed under everyone with counted orders on it plus the person who added it by
// hand; "Xóa" only takes it off that person's list. The holder of a hand-added page takes the page's orders that carry
// no Ads code at all (server rule). Staff see only themselves; the server decides who sees and changes what.
type Kind = 'webcake' | 'ladipage'
type Stat = { orders: number; sales: string | null }
type Page = { key: string; kind: Kind; name: string; link: string; people: string[]; holder: string | null; staff_page: string | null
  manual: boolean; stats: Record<string, Stat>; last_order_at: string | null; state: 'active' | 'quiet' | 'none' }
type Person = { uuid: string; name: string; code: string }
type Data = { month: string; can_manage: boolean; me: string; people: Person[]; pages: Page[] }

export const staffPagesPath = '/api/v1/crm/webcake/manage/staff-pages/'
const NONE = ''
const SIZE = 20
const money = (v: string | null | undefined) => v == null ? '—' : Math.round(Number(v)).toLocaleString('vi-VN')
const STATE = { active: 'Đang nhận đơn', quiet: 'Im lặng 3 ngày', none: 'Chưa có đơn' }
const fail = (e: unknown) => e instanceof Error ? e.message : 'Không lưu được. Thử lại.'
const send = (method: string, body: object) => request<Data>(staffPagesPath, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

export function StaffPagesPanel({ team, person, onBack }: { team: string; person: string | null; onBack: () => void }) {
  const [data, setData] = useState<Data | null>(null), [error, setError] = useState(''), [month, setMonth] = useState('')
  const [who, setWho] = useState<string | null>(person)
  const [q, setQ] = useState(''), [kind, setKind] = useState(''), [origin, setOrigin] = useState(''), [page, setPage] = useState(0)
  const [editing, setEditing] = useState<string | null>(null), [draft, setDraft] = useState({ link: '', kind: 'webcake' as Kind, holder: '' })
  const [rowError, setRowError] = useState(''), [busy, setBusy] = useState(false), [removing, setRemoving] = useState<Page | null>(null)
  useEffect(() => {
    const c = new AbortController(); setError('')
    request<Data>(`${staffPagesPath}?${new URLSearchParams({ team, ...(month ? { month } : {}) })}`, { signal: c.signal })
      .then(d => { setData(d); setWho(w => w ?? (d.can_manage ? d.people[0]?.uuid ?? NONE : d.me)) })
      .catch(e => { if (!c.signal.aborted) setError(e instanceof Error ? e.message : 'Không tải được page.') })
    return () => c.abort()
  }, [team, month])
  const people = useMemo(() => data ? [...data.people.map(p => ({ ...p, count: data.pages.filter(x => x.people.includes(p.uuid)).length })),
    ...(data.can_manage ? [{ uuid: NONE, name: 'Chưa có đơn · chưa có người giữ', code: '', count: data.pages.filter(x => !x.people.length).length }] : [])] : [], [data])
  const current = people.find(p => p.uuid === who)
  const mine = useMemo(() => !data || who == null ? [] : data.pages.filter(p => who === NONE ? !p.people.length : p.people.includes(who)), [data, who])
  const list = mine.filter(p => (!q || (p.link + ' ' + p.name).toLowerCase().includes(q.toLowerCase())) && (!kind || p.kind === kind)
    && (!origin || (origin === 'manual') === (p.holder === who)))
  const shown = list.slice(page * SIZE, page * SIZE + SIZE)
  const stat = (p: Page) => who ? p.stats[who] : undefined
  const totals = mine.reduce((a, p) => a + (stat(p)?.orders ?? 0), 0)
  const pick = (uuid: string) => { setWho(uuid); setPage(0); setEditing(null); setRowError('') }
  const save = async (fn: () => Promise<Data>) => {
    setBusy(true); setRowError('')
    try { setData(await fn()); setEditing(null); return true } catch (e) { setRowError(fail(e)); return false } finally { setBusy(false) }
  }
  const startAdd = () => { setEditing('new'); setDraft({ link: '', kind: 'webcake', holder: who ?? '' }); setRowError(''); setPage(0) }
  const startEdit = (p: Page) => { setEditing(p.key); setDraft({ link: p.link.replace(/^https?:\/\//, ''), kind: p.kind, holder: p.holder ?? '' }); setRowError('') }
  const submit = (p?: Page) => {
    if (!draft.link.trim()) { setRowError('Dán link page.'); return }
    void save(() => p?.staff_page
      ? send('PATCH', { team, uuid: p.staff_page, link: draft.link, kind: draft.kind, ...(data?.can_manage && draft.holder ? { employee: draft.holder } : {}), month: data?.month })
      : send('POST', { team, employee: who, link: draft.link, kind: draft.kind, month: data?.month }))
  }
  const keys = (p?: Page) => (e: React.KeyboardEvent) => { if (e.key === 'Enter') submit(p); if (e.key === 'Escape') { setEditing(null); setRowError('') } }
  const editRow = (p?: Page) => <tr key={p?.key ?? 'new'} className="wc-page-row sp-editing">
    <td colSpan={3}><div className="sp-edit"><select aria-label="Loại page" value={draft.kind} onChange={e => setDraft({ ...draft, kind: e.target.value as Kind })}><option value="webcake">Webcake</option><option value="ladipage">LadiPage</option></select>
      <input autoFocus aria-label="Link page" placeholder="Dán link page, ví dụ ten-mien.com/duong-dan" value={draft.link} onChange={e => setDraft({ ...draft, link: e.target.value })} onKeyDown={keys(p)}/></div>
      {p && data?.can_manage && <label className="sp-holder">Người giữ<select value={draft.holder} onChange={e => setDraft({ ...draft, holder: e.target.value })}>{data.people.map(x => <option key={x.uuid} value={x.uuid}>{x.name}</option>)}</select></label>}
      {rowError && <p role="alert" className="crm-error">{rowError}</p>}</td>
    <td className="wc-muted">Enter lưu · Esc bỏ</td>
    <td><div className="wc-config-actions"><button disabled={busy} onClick={() => submit(p)}>{busy ? 'Đang lưu…' : 'Lưu'}</button><button disabled={busy} onClick={() => { setEditing(null); setRowError('') }}>Bỏ</button></div></td></tr>
  const editable = who !== NONE && who != null
  return <SourcePanel kind="webcake" title="Page theo nhân sự" subtitle={`Webcake và LadiPage của Team · tháng ${data?.month ? data.month.split('-').reverse().join('/') : ''}`}
    actions={<><input type="month" aria-label="Tháng" value={month || data?.month || ''} onChange={e => { setMonth(e.target.value); setPage(0) }}/><button onClick={onBack}>← Về danh sách theo API</button></>}>
    {error && <p role="alert" className="crm-error">{error}</p>}
    {!data && !error ? <p role="status">Đang tải page…</p> : data && <div className={`sp-split${data.can_manage || people.length > 1 ? '' : ' sp-solo'}`}>
      {(data.can_manage || people.length > 1) && <div className="sp-people" role="listbox" aria-label="Nhân sự">
        {people.map(p => <button key={p.uuid || 'none'} role="option" aria-selected={p.uuid === who} onClick={() => pick(p.uuid)}><span>{p.name}</span><b>{p.count}</b></button>)}
      </div>}
      <div className="sp-pages">
        <div className="sp-head">
          <div><h3>{current?.name ?? '—'}</h3><p className="wc-muted">{mine.length} page · {mine.filter(p => p.kind === 'webcake').length} Webcake · {mine.filter(p => p.kind === 'ladipage').length} LadiPage{who !== NONE && <> · {totals.toLocaleString('vi-VN')} đơn trong tháng</>}</p></div>
          {editable && <button className="crm-primary" disabled={editing === 'new'} onClick={startAdd}>+ Thêm page</button>}
        </div>
        <div className="wc-tools sp-tools"><input type="search" aria-label="Tìm page" placeholder="Tìm link page…" value={q} onChange={e => { setQ(e.target.value); setPage(0) }}/>
          <select aria-label="Loại page" value={kind} onChange={e => { setKind(e.target.value); setPage(0) }}><option value="">Webcake và LadiPage</option><option value="webcake">Webcake</option><option value="ladipage">LadiPage</option></select>
          {editable && <select aria-label="Nguồn" value={origin} onChange={e => { setOrigin(e.target.value); setPage(0) }}><option value="">Mọi nguồn</option><option value="auto">Tự nhận từ đơn</option><option value="manual">Thêm tay</option></select>}</div>
        <div className="table-wrap"><table className="wc-tree sp-table" aria-label="Page của nhân sự"><thead><tr><th>Page</th><th className="lp-num">Đơn trong tháng</th><th className="lp-num">Doanh số (90%)</th><th>Trạng thái</th><th><span className="sr-only">Thao tác</span></th></tr></thead>
          <tbody>{editing === 'new' && editRow()}
            {shown.map(p => editing === p.key ? editRow(p) : <tr key={p.key} className="wc-page-row">
              <td><span className="sp-kind"><SourceLogo kind={p.kind} size={14}/></span><strong>{p.name || p.link.replace(/^https?:\/\//, '').split('/')[0]}</strong>{p.holder && p.holder === who && <span className="sp-manual" title="Đơn không có mã Ads từ page này tính cho người này">Người giữ</span>}
                {p.link && <a href={p.link} target="_blank" rel="noopener noreferrer">{p.link.replace(/^https?:\/\//, '')}</a>}</td>
              <td className="lp-num">{stat(p)?.orders ?? 0}</td><td className="lp-num">{money(stat(p)?.sales)}</td>
              <td><span className={`wc-state ${p.state === 'active' ? 'active' : 'attention'}`}>{STATE[p.state]}</span></td>
              <td>{editable && <div className="wc-config-actions">{p.staff_page && p.holder === who && <button className="wc-link" onClick={() => startEdit(p)}>Sửa</button>}<button className="wc-link" onClick={() => setRemoving(p)}>Xóa</button></div>}</td></tr>)}</tbody></table></div>
        {!list.length && editing !== 'new' && <div className="wc-empty">{mine.length ? 'Không có page phù hợp.' : editable ? 'Chưa có page. Bấm “+ Thêm page”.' : 'Không có page.'}</div>}
        {list.length > SIZE && <div className="wc-pagination"><button disabled={!page} onClick={() => setPage(page - 1)}>Trước</button><span>{page * SIZE + 1}–{Math.min(list.length, page * SIZE + SIZE)} / {list.length}</span><button disabled={(page + 1) * SIZE >= list.length} onClick={() => setPage(page + 1)}>Sau</button></div>}
      </div>
    </div>}
    {removing && <OrderOverlay title="Xóa page khỏi danh sách?" onClose={() => { if (!busy) setRemoving(null) }}><div className="wc-drawer">
      <p><b>{removing.link.replace(/^https?:\/\//, '') || removing.name}</b> sẽ không còn trong danh sách của {current?.name}.{removing.holder === who && ' Đơn mới không có mã Ads từ page này sẽ không còn tính cho người này.'} Đơn và doanh số đã tính giữ nguyên.</p>
      {rowError && <p role="alert" className="crm-error">{rowError}</p>}
      <div className="wc-actions"><button disabled={busy} onClick={() => setRemoving(null)}>Không</button><button className="crm-primary" disabled={busy} onClick={() => { const r = removing; void save(() => send('DELETE', { team, employee: who, key: r.key, month: data?.month })).then(ok => { if (ok) setRemoving(null) }) }}>{busy ? 'Đang xóa…' : 'Xóa'}</button></div>
    </div></OrderOverlay>}
  </SourcePanel>
}
