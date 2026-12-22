import type { ReactNode } from 'react'
import { SourceLogo, type SourceKind } from '../../components/PlatformIcons'
import { surface } from '../../ui/kit'
import { cx } from '../../ui/tw'
import { kitRoot } from '../ops-ui'

/** ADR-0090: one tile per source on "Cấu hình kết nối"; the detail panel below follows the chosen tile. */
export type TileState = 'ok' | 'warn' | 'off' | 'soon'
export type Tile = { id: string; kind: SourceKind; name: string; hint: string; state: TileState; status: string }

const stateTone: Record<TileState, string> = { ok: 'bg-success-transparent text-success', warn: 'bg-warning-transparent text-warning', off: 'bg-surface-2 text-ink-3 ring-1 ring-inset ring-line', soon: 'bg-info-transparent text-info' }
const stateDot: Record<TileState, string> = { ok: 'bg-success', warn: 'bg-warning', off: 'bg-ink-3', soon: 'bg-info' }
export function StatePill({ state, children }: { state: TileState; children: ReactNode }) {
  return <span className={cx('cx-state inline-flex h-[22px] items-center gap-1.5 rounded-full px-2 text-xs font-medium whitespace-nowrap', state, stateTone[state])}><span className={cx('size-1.5 rounded-full', stateDot[state])} aria-hidden="true"/>{children}</span>
}

export function SourceTiles({ label, tiles, selected, onSelect }: { label: string; tiles: Tile[]; selected: string; onSelect: (id: string) => void }) {
  return <div {...kitRoot} className="tw cx-tiles grid grid-cols-4 gap-3 max-xl:grid-cols-2 max-sm:gap-2" role="group" aria-label={label}>
    {tiles.map(t => { const on = t.id === selected; return <button key={t.id} type="button" className={cx('cx-tile grid min-w-0 cursor-pointer content-start gap-1 rounded-card border bg-surface p-3.5 text-left shadow-card transition-[border-color,box-shadow,transform] duration-150 hover:-translate-y-px hover:border-line-2 focus-visible:shadow-ring focus-visible:outline-none max-sm:p-3', on ? 'border-primary! ring-1 ring-primary' : 'border-line', t.state === 'soon' && !on && 'opacity-75')} aria-pressed={on} onClick={() => onSelect(t.id)}>
      <span className="cx-tile-top mb-1.5 flex items-start justify-between gap-2"><SourceLogo kind={t.kind} size={30}/><StatePill state={t.state}>{t.status}</StatePill></span>
      <span className="cx-tile-name text-sm font-semibold text-ink">{t.name}</span>
      <span className="cx-tile-hint truncate text-xs text-ink-3">{t.hint}</span>
    </button> })}
  </div>
}

/** One source's panel. Its body and actions stay legacy blocks unless `kit` (the caller's markup is Tailwind). */
export function SourcePanel({ kind, title, subtitle, actions, children, kit = false }: { kind: SourceKind; title: string; subtitle: string; actions?: ReactNode; children: ReactNode; kit?: boolean | 'auto' }) {
  return <section {...kitRoot} className={cx('tw cx-panel min-w-0', surface)} aria-label={title}>
    <header className="cx-panel-head flex flex-wrap items-center gap-3 border-b border-line px-5 py-3.5 max-sm:px-4"><SourceLogo kind={kind} size={32}/><div className="grid min-w-0 flex-[1_1_200px] gap-0.5"><h2 className="text-[15px] font-semibold text-ink">{title}</h2><p className="text-[13px] text-ink-3 tabular-nums">{subtitle}</p></div>{actions && <div className={cx('cx-panel-actions flex flex-wrap items-center gap-2', !kit && 'crm-legacy', kit === 'auto' && 'kit-auto')}>{actions}</div>}</header>
    <div className={cx('cx-panel-body min-w-0', kit ? 'grid grid-cols-[minmax(0,1fr)] gap-3 p-4 max-sm:p-3' : 'crm-legacy', kit === 'auto' && 'kit-auto')}>{children}</div>
  </section>
}

// Planned sources: no request is made; the screen only explains how the connection will work.
const SOON: Record<string, { kind: SourceKind; title: string; how: string; steps: string[] }> = {
  shopee_shop: { kind: 'shopee', title: 'Shopee shop', how: 'Chủ shop đăng nhập Shopee và cho phép app CRM đọc đơn hàng. CRM không giữ mật khẩu shop.',
    steps: ['Bấm Ủy quyền, mở trang Shopee Open Platform.', 'Chủ shop chọn shop và đồng ý.', 'CRM đọc đơn, doanh thu theo shop và gán vào Team.'] },
  tiktok_shop: { kind: 'tiktok', title: 'TikTok Shop', how: 'Chủ shop cho phép app CRM đọc đơn hàng từ TikTok Shop.',
    steps: ['Bấm Ủy quyền, mở trang TikTok Shop Partner.', 'Chủ shop chọn shop và đồng ý.', 'CRM đọc đơn, doanh thu và gán vào Team.'] },
  google: { kind: 'google', title: 'Google Ads', how: 'Đọc qua MCC của công ty: mã MCC và khóa của một service account có vai trò Chỉ đọc trên MCC.',
    steps: ['Lấy mã MCC chứa các tài khoản Google Ads của Team.', 'Lấy file khóa JSON của service account công ty.'] },
  tiktok_ads: { kind: 'tiktok', title: 'TikTok Ads', how: 'Business Center cấp quyền cho app CRM chỉ đọc báo cáo quảng cáo.',
    steps: ['Bấm Ủy quyền, mở trang TikTok for Business.', 'Chọn Business Center và tài khoản quảng cáo, chỉ quyền đọc báo cáo.', 'CRM đọc chi phí theo ngày, theo campaign.'] },
  shopee_ads: { kind: 'shopee', title: 'Shopee Ads', how: 'Chủ shop cho phép app CRM đọc chi phí quảng cáo của shop.',
    steps: ['Bấm Ủy quyền, mở trang Shopee Open Platform.', 'Chủ shop đồng ý quyền đọc quảng cáo.', 'CRM đọc chi phí quảng cáo theo ngày.'] },
}

export function ComingSoonPanel({ id }: { id: string }) {
  const s = SOON[id]
  if (!s) return null
  return <SourcePanel kit kind={s.kind} title={s.title} subtitle="Sắp có" actions={<StatePill state="soon">Sắp có</StatePill>}>
    <div className="cx-soon grid max-w-2xl gap-3 p-1">
      <h3 className="text-sm font-semibold text-ink">{s.kind === 'google' ? 'Kết nối bằng mã MCC và khóa chỉ đọc' : 'Kết nối bằng nút ủy quyền'}</h3>
      <p className="text-[13px] text-ink-2">{s.how}</p>
      <ol className="grid gap-2">{s.steps.map((step, i) => <li key={step} className="flex items-start gap-2.5 text-[13px] text-ink-2"><span className="grid size-5 shrink-0 place-items-center rounded-full bg-surface-2 text-[11px] font-semibold text-ink-2 ring-1 ring-line">{i + 1}</span>{step}</li>)}</ol>
      <p className="cx-muted text-xs text-ink-3">Cần ADR được duyệt trước khi làm thật.</p>
    </div>
  </SourcePanel>
}
