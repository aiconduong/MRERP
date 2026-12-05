import { useState } from 'react'
import { request } from '../api'
import { saveFacebookToken } from './facebookToken'

// ADR-0124 (user 02/12/2026): "team thái lan có 2 BM… sửa thành giống ladipage doanh số (nhập nhiều key POS)".
// One box per Facebook token (one per Business Manager), like the POS keys: Token 1 is the Team's source, Token 2…N
// are added with "+ Thêm token". Every box is replaced, restored, checked or removed on its own. The token never
// comes back to the browser: a box shows the fingerprint (prefix of the server's HMAC) only.
type Pair = { id: string; name: string }
type Identity = Pair & { kind?: 'system_user' | 'user' | null }
type Previous = { fingerprint: string; saved_at: string | null; kind?: 'own' | 'shared' } | null
export type TokenInfo = { id: string | null; label: string; fingerprint: string; accounts: number; checked_at: string | null
  status: 'ok' | 'partial' | 'token_error' | 'unknown'; identity?: Identity; businesses?: Pair[] }
export type ExtraToken = { id: string; label: string; fingerprint: string; previous: Previous; can_restore: boolean; can_configure: boolean; can_remove: boolean }
export type TokenPerms = { can_configure: boolean; can_create?: boolean; previous?: Previous; can_restore?: boolean; tokens?: ExtraToken[]; can_add?: boolean; max_tokens?: number }
type Box = { id: string | null; label: string; info?: TokenInfo; fingerprint: string; previous: Previous; canChange: boolean; canRestore: boolean; canRemove: boolean }

const url = '/api/v1/crm/facebook/configuration/'
const time = (s: string | null | undefined) => s ? new Date(s).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'
const STATUS = { ok: ['ok', 'Hoạt động'], partial: ['warn', 'Thiếu quyền một số tài khoản'], token_error: ['err', 'Lỗi token'], unknown: ['gray', 'Chưa kiểm tra'] } as const
const KIND = { system_user: 'System User', user: 'Tài khoản Facebook' } as const

export function CpqcTokenBoxes({ team, tokens, perms, own, shared, sharedTeams, canRefresh, checking, onRefresh, onChanged }: {
  team: string; tokens: TokenInfo[]; perms: TokenPerms; own: boolean; shared: boolean; sharedTeams: number; canRefresh: boolean
  checking: string | null | undefined; onRefresh: (id: string | null) => void; onChanged: (notice: string) => void
}) {
  const [typed, setTyped] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [adding, setAdding] = useState(false), [confirm, setConfirm] = useState<{ id: string; kind: 'remove' | 'restore' } | null>(null)
  const extras = perms.tokens ?? []
  const info = (id: string | null) => tokens.find(t => t.id === id)
  // Token 1 on the shared token: its box gives the Team its own token (create); the shared token is changed elsewhere.
  const boxes: Box[] = [
    { id: null, label: 'Token 1', info: info(null), fingerprint: info(null)?.fingerprint ?? '', previous: perms.previous ?? null,
      canChange: own ? perms.can_configure : !!perms.can_create, canRestore: !!perms.can_restore,
      canRemove: own && perms.can_configure && extras.length > 0 },
    ...extras.map(t => ({ id: t.id, label: t.label, info: info(t.id), fingerprint: t.fingerprint, previous: t.previous,
      canChange: t.can_configure, canRestore: t.can_restore, canRemove: t.can_remove })),
  ]
  const key = (id: string | null) => id ?? 'first'
  async function run(work: () => Promise<string>) {
    setBusy(true); setError('')
    try { const notice = await work(); setConfirm(null); onChanged(notice) }
    catch (e) { setError(e instanceof Error ? e.message : 'Chưa lưu được token.') }
    finally { setBusy(false) }
  }
  function save(box: Box | null) {
    const k = box ? key(box.id) : 'new'
    const value = (typed[k] ?? '').trim()
    if (!value) return
    setTyped(t => ({ ...t, [k]: '' }))  // the pasted token leaves the page state at once
    void run(async () => {
      const r = await saveFacebookToken(team, value, box === null ? { mode: 'add' } : box.id ? { token: box.id } : { mode: own ? 'rotate' : 'create' })
      if (box === null) setAdding(false)
      if (r?.merged_into) return r.detail || `Token này đã có ở ${r.merged_into}; đã gộp.`
      return box === null ? `Đã thêm Token ${boxes.length + 1}.` : `Đã lưu token mới cho ${box.label}.`
    })
  }
  function act(box: Box, kind: 'remove' | 'restore') {
    void run(async () => {
      await request(url, { method: 'POST', body: JSON.stringify(box.id ? { team, action: kind, token: box.id } : { team, action: kind }) })
      return kind === 'restore' ? `Đã quay lại token trước của ${box.label}.` : box.id ? `Đã xóa ${box.label}.` : 'Đã xóa Token 1. Token 2 lên làm Token 1.'
    })
  }
  const canAdd = !!perms.can_add && own
  return <div className="cpqc-tokens" aria-label="Token Facebook của Team">
    {error && <p role="alert" className="crm-error">{error}</p>}
    {boxes.map(box => {
      const i = box.info, k = key(box.id), tag = STATUS[i?.status ?? 'unknown']
      const asking = confirm && confirm.id === k ? confirm.kind : null
      return <div className="pos-keybox cpqc-tokenbox" key={k} role="group" aria-label={box.label}>
        <div className="cpqc-tokenhead"><span className="pos-keylabel">{box.label}</span>
          {box.id === null && shared && <span className="cpqc-tag gray">Token chung · {sharedTeams} Team</span>}
          <span className={`cpqc-tag ${tag[0]}`}>{tag[1]}</span>
          {i && <small>{i.accounts} tài khoản</small>}</div>
        <div className="cpqc-tokenmeta">
          {i?.identity ? <span><strong>{i.identity.name}</strong>{i.identity.kind && <> · {KIND[i.identity.kind]}</>} · ID {i.identity.id}</span> : checking === box.id ? <span>Đang kiểm tra…</span> : null}
          {!!i?.businesses?.length && <span>BM: {i.businesses.map(b => `${b.name} · ID ${b.id}`).join(', ')}</span>}
          {i?.checked_at && <span>Kiểm tra lúc {time(i.checked_at)}</span>}
        </div>
        {box.canChange && <div className="pos-keyrow">
          <input type="password" autoComplete="off" spellCheck={false} maxLength={8191} aria-label={box.id === null && !own ? 'Token riêng cho Team' : box.label}
            placeholder={box.fingerprint ? `Đã lưu · mã ${box.fingerprint}` : 'Dán token'} value={typed[k] ?? ''} disabled={busy}
            onChange={e => setTyped(t => ({ ...t, [k]: e.target.value }))} onKeyDown={e => { if (e.key === 'Enter') save(box) }} />
          <button className="crm-primary" disabled={busy || !(typed[k] ?? '').trim()} onClick={() => save(box)}>{box.id === null && !own ? 'Thêm token riêng' : 'Đổi token'}</button>
        </div>}
        <div className="cpqc-tokenactions">
          {canRefresh && <button disabled={busy || checking !== undefined} onClick={() => onRefresh(box.id)}>{checking === box.id ? 'Đang kiểm tra…' : 'Kiểm tra quyền'}</button>}
          {box.previous && box.canChange && <small>Token trước: mã <code>{box.previous.fingerprint}</code> · thay lúc {time(box.previous.saved_at)}</small>}
          {box.canRestore && box.previous && <button className="wc-link" disabled={busy} aria-expanded={asking === 'restore'} onClick={() => setConfirm(asking === 'restore' ? null : { id: k, kind: 'restore' })}>Quay lại token trước</button>}
          {box.canRemove && <button className="crm-danger" disabled={busy} aria-expanded={asking === 'remove'} onClick={() => setConfirm(asking === 'remove' ? null : { id: k, kind: 'remove' })}>Xóa</button>}
        </div>
        {asking && <div className="cpqc-rotate" role="group" aria-label={asking === 'remove' ? `Xác nhận xóa ${box.label}` : 'Xác nhận quay lại token trước'}>
          <p>{asking === 'restore'
            ? `Quay lại token mã ${box.previous?.fingerprint} cho ${box.label}? Chi phí đã lấy giữ nguyên.`
            : box.id === null
              ? 'Xóa Token 1? Token 2 lên làm Token 1. Tài khoản chỉ Token 1 đọc sẽ ngừng tính; chi phí đã tính vẫn giữ.'
              : `Xóa ${box.label}? Tài khoản chỉ token này đọc sẽ ngừng tính; chi phí đã tính vẫn giữ.`}</p>
          <button className="crm-primary" disabled={busy} onClick={() => act(box, asking)}>{busy ? 'Đang xử lý…' : asking === 'restore' ? 'Xác nhận quay lại' : 'Xóa token'}</button>
          <button disabled={busy} onClick={() => setConfirm(null)}>Hủy</button>
        </div>}
      </div>
    })}
    {adding && <div className="pos-keybox cpqc-tokenbox" role="group" aria-label={`Token ${boxes.length + 1}`}>
      <span className="pos-keylabel">Token {boxes.length + 1}</span>
      <div className="pos-keyrow"><input type="password" autoComplete="off" spellCheck={false} maxLength={8191} aria-label={`Token ${boxes.length + 1}`}
        placeholder="Dán token của BM khác" value={typed.new ?? ''} disabled={busy} autoFocus
        onChange={e => setTyped(t => ({ ...t, new: e.target.value }))} onKeyDown={e => { if (e.key === 'Enter') save(null) }} />
        <button className="crm-primary" disabled={busy || !(typed.new ?? '').trim()} onClick={() => save(null)}>{busy ? 'Đang kiểm tra…' : 'Lưu'}</button>
        <button disabled={busy} onClick={() => { setAdding(false); setTyped(t => ({ ...t, new: '' })) }}>Hủy</button></div>
      <small className="cpqc-hint">Token System User của BM khác, quyền ads_read. CRM tự lấy tài khoản của token này; tài khoản các token khác đang đọc giữ nguyên.</small>
    </div>}
    {canAdd && !adding && <button className="pos-add" onClick={() => setAdding(true)}>+ Thêm token</button>}
  </div>
}
