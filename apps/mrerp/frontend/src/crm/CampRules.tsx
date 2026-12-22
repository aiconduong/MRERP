// ADR-0167: "Tên camp" of one Team in Cấu hình kết nối. Rules only check names: costs still go by the code a name
// starts with, and CRM never renames a campaign on Facebook or Google.
import { useEffect, useMemo, useState } from 'react'
import { request } from '../api'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { SourceLogo } from '../components/PlatformIcons'
import { AppIcon } from '../components/AppIcon'
import { Badge, Button, control, Notice, Segmented, Skeleton, surface } from '../ui/kit'
import { denseTd, denseTh, fieldLabel } from './ops-ui'
import { cx } from '../ui/tw'
import { judge, readName, type Camp, type Piece, type Rule } from './camp-rules'

const PIECES: Record<Piece['kind'], { label: string; sample: string; tone: string }> = {
  code: { label: 'Mã Ads', sample: 'KHOA01', tone: '#0F766E' }, word: { label: 'Chữ cố định', sample: 'VIT', tone: '#6941C6' }, product: { label: 'Sản phẩm', sample: 'DRAIN TABLETS', tone: '#B54708' },
  date: { label: 'Ngày', sample: '17/12', tone: '#026AA2' }, tag: { label: 'Nhãn', sample: 'VKM1', tone: '#C01048' },
}
const nameOf = (p: Piece) => p.kind === 'word' ? p.value || 'Chữ' : PIECES[p.kind].label
const sample = (r: Rule) => r.pieces.map(p => p.kind === 'word' ? p.value : PIECES[p.kind].sample).join(' - ')

function Pattern({ rule }: { rule: Rule }) {
  return <span className="flex flex-wrap items-center gap-1">{rule.pieces.map((p, i) => <span key={p.id} className="inline-flex items-center gap-1">{i > 0 && <span className="text-ink-3">-</span>}<span className={cx('rounded-md px-1.5 py-0.5 text-[11px] font-semibold whitespace-nowrap', !p.required && 'opacity-65')} style={{ color: PIECES[p.kind].tone, background: PIECES[p.kind].tone + '17' }}>{nameOf(p)}</span></span>)}</span>
}

type Data = { team: string; month: string; version: number; can_edit: boolean; rules: Rule[]; codes: string[] | null; campaigns: Camp[] }
const PAGE = 200
const path = '/api/v1/crm/campaigns/name-rules/'
const money = (c: Camp) => c.currency === 'VND' ? `${c.spend.toLocaleString('vi-VN')} đ` : `${c.spend.toLocaleString('vi-VN')} ${c.currency}`
const fresh = () => Math.random().toString(36).slice(2, 10)

/** "Tên camp" of one Team. The server decides who edits; codes are null for a login that may not see the Team's data. */
export function CampRules({ team, name }: { team: string; name: string }) {
  const [data, setData] = useState<Data | null>(null), [error, setError] = useState(''), [done, setDone] = useState(''), [revision, setRevision] = useState(0)
  const [pick, setPick] = useState(''), [draft, setDraft] = useState<Rule | null>(null), [saving, setSaving] = useState(false), [removing, setRemoving] = useState(false)
  const [tryName, setTryName] = useState(''), [show, setShow] = useState<'bad' | 'good'>('bad'), [limit, setLimit] = useState(PAGE)
  useEffect(() => {
    const c = new AbortController()
    request<Data>(`${path}?${new URLSearchParams({ team })}`, { signal: c.signal }).then(r => { setData(r); setError('') }).catch(e => { if (!c.signal.aborted) setError(e instanceof Error ? e.message : 'Không tải được quy tắc.') })
    return () => c.abort()
  }, [team, revision])
  const codes = useMemo(() => data?.codes ? new Set(data.codes) : null, [data?.codes])
  // While editing, the cards and the table follow the draft.
  const rules = useMemo(() => !data ? [] : !draft ? data.rules : data.rules.some(r => r.id === draft.id) ? data.rules.map(r => r.id === draft.id ? draft : r) : [...data.rules, draft], [data, draft])
  const judged = useMemo(() => judge(data?.campaigns ?? [], rules, codes), [data?.campaigns, rules, codes])
  if (!data) return error ? <Notice>{error} <Button size="xs" onClick={() => { setError(''); setRevision(v => v + 1) }}>Thử lại</Button></Notice> : <div role="status" className="grid gap-3"><span className="sr-only">Đang tải quy tắc tên camp…</span><Skeleton className="h-36 w-full"/><Skeleton className="h-64 w-full"/></div>
  const rule = draft ?? rules.find(r => r.id === pick) ?? rules[0], editing = !!draft, canEdit = data.can_edit, seen = data.codes !== null
  const rows = rule ? judged.get(rule.id) ?? [] : [], bad = rows.filter(x => !x.read.ok), good = rows.filter(x => x.read.ok), list = show === 'bad' ? bad : good
  const trial = rule && tryName.trim() ? readName(tryName, rule, codes, false) : null
  const change = (pieces: Piece[]) => rule && setDraft({ ...rule, pieces })
  const move = (i: number, by: number) => { const next = [...rule.pieces], [p] = next.splice(i, 1); next.splice(i + by, 0, p); change(next) }
  const start = (r: Rule) => { setDraft(structuredClone(r)); setPick(r.id); setError(''); setDone('') }
  const stop = () => { setDraft(null); setError(''); setDone('') }
  const choose = (id: string) => { stop(); setPick(id); setShow('bad'); setLimit(PAGE) }
  const add = () => start({ id: fresh(), name: 'Rule mới', platforms: ['google', 'facebook'], pieces: [{ id: 'a', kind: 'code', value: '', required: true }, { id: 'b', kind: 'product', value: '', required: true }] })
  const isNew = editing && !data.rules.some(r => r.id === rule.id)
  async function put(next: Rule[], message: string) {
    setSaving(true); setError('')
    try {
      const r = await request<{ version: number; rules: Rule[] }>(path, { method: 'PUT', body: JSON.stringify({ team, version: data!.version, rules: next }) })
      setData(d => d && { ...d, version: r.version, rules: r.rules }); setDraft(null); setDone(message)
    } catch (e) { setError(e instanceof Error ? e.message : 'Không lưu được.') } finally { setSaving(false); setRemoving(false) }
  }
  const monthTitle = `Camp tháng ${Number(data.month.slice(5))}`
  return <div className="grid min-w-0 gap-4">
    <div className="grid grid-cols-3 gap-3 max-xl:grid-cols-2 max-sm:grid-cols-1" role="group" aria-label="Rule của Team">
      {rules.map(r => { const all = judged.get(r.id) ?? [], ok = all.filter(x => x.read.ok).length, pct = all.length ? Math.floor(ok / all.length * 100) : 0, on = r.id === rule?.id
        return <button key={r.id} type="button" aria-pressed={on} onClick={() => { if (r.id !== draft?.id) choose(r.id) }} className={cx(surface, 'grid min-w-0 cursor-pointer content-start gap-2.5 p-4 text-left transition-[border-color,box-shadow] duration-150 hover:border-line-2 focus-visible:shadow-ring focus-visible:outline-none', on && 'border-primary! ring-1 ring-primary')}>
          <span className="flex items-center justify-between gap-2"><b className="truncate text-sm font-semibold text-ink">{r.name}</b><span className="flex gap-1">{r.platforms.map(p => <SourceLogo key={p} kind={p} size={20}/>)}</span></span>
          <Pattern rule={r}/>
          {seen && <><span className="flex items-baseline gap-1.5"><b className="text-[26px] leading-none font-semibold tracking-tight text-ink tabular-nums">{all.length ? `${pct}%` : '—'}</b><span className="text-xs text-ink-3 tabular-nums">{ok}/{all.length} camp đúng</span></span>
          <span className="h-1.5 overflow-hidden rounded-full bg-surface-2" aria-hidden="true"><span className={cx('block h-full rounded-full', pct >= 80 ? 'bg-success' : 'bg-warning')} style={{ width: `${pct}%` }}/></span></>}
        </button> })}
      {canEdit && !isNew && <button type="button" onClick={add} className="grid min-h-[150px] cursor-pointer place-items-center rounded-card border border-dashed border-line-2 bg-transparent text-[13px] font-medium text-ink-2 hover:border-primary hover:text-primary focus-visible:shadow-ring focus-visible:outline-none"><span className="inline-flex items-center gap-2"><AppIcon name="plus" size={16}/>Thêm rule</span></button>}
    </div>

    {done && <Notice tone="success" onClose={() => setDone('')}>{done}</Notice>}
    {error && <Notice onClose={() => setError('')}>{error}</Notice>}
    {!rules.length && !canEdit && <p className="text-[13px] text-ink-3">Team chưa có rule.</p>}

    {rule && <section className={cx(surface, 'min-w-0')} aria-label={rule.name}>
      <header className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3.5"><div className="grid min-w-0 flex-1 gap-0.5">{editing ? <input aria-label="Tên rule" maxLength={60} className={cx(control, 'max-w-72 font-semibold')} value={rule.name} onChange={e => setDraft({ ...rule, name: e.target.value })}/> : <h2 className="text-[15px] font-semibold text-ink">{rule.name} · {name}</h2>}</div>
        {editing ? <div className="flex gap-2">{!isNew && <Button size="sm" variant="ghost" icon="trash" disabled={saving} onClick={() => setRemoving(true)}>Xóa rule</Button>}<Button size="sm" variant="ghost" disabled={saving} onClick={stop}>Hủy</Button><Button size="sm" variant="primary" icon="check" disabled={saving || !rule.name.trim() || !rule.platforms.length || rule.pieces.length < 2 || rule.pieces.some(p => p.kind === 'word' && !p.value.trim())} onClick={() => void put(rules, 'Đã lưu rule tên camp.')}>{saving ? 'Đang lưu…' : 'Lưu rule'}</Button></div> : canEdit ? <Button size="sm" variant="primary" icon="edit" onClick={() => start(rule)}>Sửa rule</Button> : <Badge dot={false}>Chỉ xem</Badge>}</header>
      <div className="grid gap-4 p-5">
        {editing && <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Áp dụng cho">{(['google', 'facebook'] as const).map(p => { const on = rule.platforms.includes(p); return <button key={p} type="button" aria-pressed={on} onClick={() => setDraft({ ...rule, platforms: on ? rule.platforms.filter(x => x !== p) : [...rule.platforms, p] })} className={cx('inline-flex h-9 cursor-pointer items-center gap-2 rounded-ctl border px-3 text-[13px] font-medium', on ? 'border-primary bg-primary-transparent text-ink' : 'border-line bg-surface text-ink-3')}><SourceLogo kind={p} size={18}/>{p === 'google' ? 'Google' : 'Facebook'}{on && <AppIcon name="check" size={14}/>}</button> })}</div>}
        <div className="flex flex-wrap items-stretch gap-2">{rule.pieces.map((p, i) => <div key={p.id} className="flex items-center gap-2">{i > 0 && <span className="text-lg text-ink-3">-</span>}
          <div className="grid min-w-[120px] gap-1.5 rounded-xl border border-line bg-surface p-2.5" style={{ borderTop: `3px solid ${PIECES[p.kind].tone}` }}>
            <span className="flex items-center justify-between gap-2"><b className="text-xs font-semibold" style={{ color: PIECES[p.kind].tone }}>{PIECES[p.kind].label}</b>{editing && p.kind !== 'code' && <button type="button" aria-label={`Bỏ ${nameOf(p)}`} className="cursor-pointer text-ink-3 hover:text-danger" onClick={() => change(rule.pieces.filter(x => x !== p))}><AppIcon name="close" size={13}/></button>}</span>
            {editing && p.kind === 'word' ? <input aria-label="Chữ cố định" className={cx(control, 'h-7! w-24 px-2 text-xs uppercase')} maxLength={30} value={p.value} onChange={e => change(rule.pieces.map(x => x === p ? { ...p, value: e.target.value.toUpperCase().replaceAll('-', '') } : x))}/> : <span className="text-[13px] font-medium text-ink">{p.kind === 'word' ? p.value : PIECES[p.kind].sample}</span>}
            {editing ? <span className="flex items-center justify-between gap-2 text-[11px] text-ink-2"><label className="inline-flex cursor-pointer items-center gap-1"><input type="checkbox" checked={p.required} disabled={p.kind === 'code'} onChange={e => change(rule.pieces.map(x => x === p ? { ...p, required: e.target.checked } : x))}/>Bắt buộc</label>{i > 0 && <span className="flex">{i > 1 && <button type="button" aria-label={`Chuyển ${nameOf(p)} sang trái`} className="cursor-pointer px-1 text-ink-3 hover:text-ink" onClick={() => move(i, -1)}>←</button>}{i < rule.pieces.length - 1 && <button type="button" aria-label={`Chuyển ${nameOf(p)} sang phải`} className="cursor-pointer px-1 text-ink-3 hover:text-ink" onClick={() => move(i, 1)}>→</button>}</span>}</span> : <span className="text-[11px] text-ink-3">{p.required ? 'Bắt buộc' : 'Có cũng được'}</span>}
          </div></div>)}
          {editing && rule.pieces.length < 10 && <div className="flex flex-wrap items-center gap-1.5">{(['word', 'product', 'date', 'tag'] as const).filter(k => k === 'word' || !rule.pieces.some(p => p.kind === k)).map(k => <Button key={k} size="xs" icon="plus" onClick={() => change([...rule.pieces, { id: fresh(), kind: k, value: '', required: k !== 'tag' }])}>{PIECES[k].label}</Button>)}</div>}
        </div>
        <div className="grid grid-cols-2 gap-3 max-lg:grid-cols-1">
          <div className={fieldLabel}>Tên mẫu<div className="flex min-h-9 items-center gap-2 rounded-ctl border border-line bg-surface-2 px-3 py-1.5 font-mono text-[13px] text-ink"><span className="min-w-0 flex-1 break-words">{sample(rule)}</span><button type="button" className="cursor-pointer text-ink-3 hover:text-ink" aria-label="Sao chép tên mẫu" onClick={() => { void navigator.clipboard?.writeText(sample(rule)); setDone('Đã sao chép tên mẫu.') }}><AppIcon name="paperclip" size={15}/></button></div></div>
          <label className={fieldLabel}>Thử một tên camp<input className={control} placeholder="Dán tên camp vào đây" value={tryName} onChange={e => setTryName(e.target.value)}/></label>
        </div>
        {trial && <div className="flex flex-wrap items-center gap-2" role="status">{trial.parts.map((x, i) => <span key={i} className={cx('inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs', x.ok ? 'bg-success-transparent text-success' : x.piece.required ? 'bg-danger-transparent text-danger' : 'bg-surface-2 text-ink-3')}><b className="font-semibold">{nameOf(x.piece)}</b>{x.text || 'thiếu'}</span>)}<Badge tone={trial.ok ? 'official' : 'terminated'}>{trial.ok ? 'Đúng rule' : trial.why}</Badge></div>}
      </div>
    </section>}

    {rule && seen && <section className={cx(surface, 'min-w-0 overflow-hidden')} aria-label={monthTitle}>
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3"><h2 className="text-[15px] font-semibold text-ink">{monthTitle}</h2><Segmented label="Lọc camp" value={show} onChange={v => { setShow(v); setLimit(PAGE) }} options={[['bad', `Sai rule ${bad.length}`], ['good', `Đúng rule ${good.length}`]] as const}/></header>
      <div className="max-h-[420px] overflow-auto"><table className="w-full min-w-[720px] border-separate border-spacing-0"><thead><tr><th className={denseTh}>Tên camp</th><th className={denseTh}>Nhân sự</th><th className={denseTh}>{show === 'bad' ? 'Sai ở đâu' : 'Sản phẩm'}</th><th className={cx(denseTh, 'text-right')}>Chi phí</th></tr></thead>
        <tbody>{list.slice(0, limit).map(({ camp: c, read: r }) => <tr key={c.platform + c.id} className="hover:bg-surface-2/60"><td className={denseTd}><span className="flex items-start gap-2"><SourceLogo kind={c.platform} size={18}/><span className="font-medium break-words text-ink">{c.name}</span></span></td><td className={cx(denseTd, 'whitespace-nowrap')}>{c.person ?? <span className="text-ink-3">Chưa nhận diện</span>}</td><td className={denseTd}>{show === 'bad' ? <span className="font-medium text-danger">{r.why}</span> : r.parts.find(x => x.piece.kind === 'product')?.text ?? '—'}</td><td className={cx(denseTd, 'text-right whitespace-nowrap tabular-nums')}>{money(c)}</td></tr>)}
          {!list.length && <tr><td colSpan={4} className={cx(denseTd, 'py-8 text-center text-ink-3')}>{!rows.length ? 'Chưa có camp.' : show === 'bad' ? 'Mọi camp đều đúng rule.' : 'Chưa có camp nào đúng rule.'}</td></tr>}</tbody></table></div>
      {list.length > limit && <div className="border-t border-line p-2 text-center"><Button size="sm" variant="ghost" onClick={() => setLimit(v => v + PAGE)}>Xem thêm {Math.min(PAGE, list.length - limit)}</Button></div>}
    </section>}
    {removing && rule && <ConfirmDialog title="Xóa rule?" message={`Xóa rule “${rule.name}” của ${name}.`} confirmLabel="Xóa rule" busy={saving} onCancel={() => setRemoving(false)} onConfirm={() => void put(data.rules.filter(r => r.id !== rule.id), 'Đã xóa rule.')}/>}
  </div>
}
