import type { ReactNode } from 'react'
import { SourceLogo, type SourceKind } from '../../components/PlatformIcons'

/** ADR-0090: one tile per source on "Cấu hình kết nối"; the detail panel below follows the chosen tile. */
export type TileState = 'ok' | 'warn' | 'off' | 'soon'
export type Tile = { id: string; kind: SourceKind; name: string; hint: string; state: TileState; status: string }

export function SourceTiles({ label, tiles, selected, onSelect }: { label: string; tiles: Tile[]; selected: string; onSelect: (id: string) => void }) {
  return <div className="cx-tiles" role="group" aria-label={label}>
    {tiles.map(t => <button key={t.id} type="button" className="cx-tile" aria-pressed={t.id === selected} onClick={() => onSelect(t.id)}>
      <span className="cx-tile-top"><SourceLogo kind={t.kind}/><span className={`cx-state ${t.state}`}>{t.status}</span></span>
      <span className="cx-tile-name">{t.name}</span>
      <span className="cx-tile-hint">{t.hint}</span>
    </button>)}
  </div>
}

export function SourcePanel({ kind, title, subtitle, actions, children }: { kind: SourceKind; title: string; subtitle: string; actions?: ReactNode; children: ReactNode }) {
  return <section className="cx-panel" aria-label={title}>
    <header className="cx-panel-head"><SourceLogo kind={kind}/><div><h2>{title}</h2><p>{subtitle}</p></div>{actions && <div className="cx-panel-actions">{actions}</div>}</header>
    <div className="cx-panel-body">{children}</div>
  </section>
}

// Planned sources: no request is made; the screen only explains how the connection will work.
const SOON: Record<string, { kind: SourceKind; title: string; how: string; steps: string[] }> = {
  shopee_shop: { kind: 'shopee', title: 'Shopee shop', how: 'Chủ shop đăng nhập Shopee và cho phép app CRM đọc đơn hàng. CRM không giữ mật khẩu shop.',
    steps: ['Bấm Ủy quyền, mở trang Shopee Open Platform.', 'Chủ shop chọn shop và đồng ý.', 'CRM đọc đơn, doanh thu theo shop và gán vào Team.'] },
  tiktok_shop: { kind: 'tiktok', title: 'TikTok Shop', how: 'Chủ shop cho phép app CRM đọc đơn hàng từ TikTok Shop.',
    steps: ['Bấm Ủy quyền, mở trang TikTok Shop Partner.', 'Chủ shop chọn shop và đồng ý.', 'CRM đọc đơn, doanh thu và gán vào Team.'] },
  google: { kind: 'google', title: 'Google Ads', how: 'Đọc qua MCC của công ty: mã MCC và khóa của một service account có vai trò Chỉ đọc trên MCC.',
    steps: ['Lấy mã MCC chứa các tài khoản Google Ads của Team.', 'Lấy file khóa JSON của service account công ty.', 'CRM đọc chi phí theo ngày, theo campaign; gán theo mã nhân sự trong tên campaign.'] },
  tiktok_ads: { kind: 'tiktok', title: 'TikTok Ads', how: 'Business Center cấp quyền cho app CRM chỉ đọc báo cáo quảng cáo.',
    steps: ['Bấm Ủy quyền, mở trang TikTok for Business.', 'Chọn Business Center và tài khoản quảng cáo, chỉ quyền đọc báo cáo.', 'CRM đọc chi phí theo ngày, theo campaign.'] },
  shopee_ads: { kind: 'shopee', title: 'Shopee Ads', how: 'Chủ shop cho phép app CRM đọc chi phí quảng cáo của shop.',
    steps: ['Bấm Ủy quyền, mở trang Shopee Open Platform.', 'Chủ shop đồng ý quyền đọc quảng cáo.', 'CRM đọc chi phí quảng cáo theo ngày.'] },
}

export function ComingSoonPanel({ id }: { id: string }) {
  const s = SOON[id]
  if (!s) return null
  return <SourcePanel kind={s.kind} title={s.title} subtitle="Chưa hiện thực · bản xem trước" actions={<span className="cx-state soon">Sắp có</span>}>
    <div className="cx-soon">
      <h3>{s.kind === 'google' ? 'Kết nối bằng mã MCC và khóa chỉ đọc' : 'Kết nối bằng nút ủy quyền'}</h3>
      <p>{s.how}</p>
      <ol>{s.steps.map(step => <li key={step}>{step}</li>)}</ol>
      <p className="cx-muted">Cần ADR được duyệt trước khi làm thật.</p>
    </div>
  </SourcePanel>
}
