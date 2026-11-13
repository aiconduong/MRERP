import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { giftIconFor, giftTemplates } from './gift-templates'
import type { GiftIconName, GiftTemplate } from './gift-templates'

export type RewardGift = {
  uuid: string
  title: string
  description: string
  category: string
  cost: number
  stock: number
  updated_at?: string
  active: boolean
}

const paths: Record<GiftIconName, ReactNode> = {
  food: <><circle cx="14" cy="12" r="7"/><path d="M2 3v5a2 2 0 0 0 4 0V3M4 3v18M22 3v18"/></>,
  travel: <path d="m21 3-5.5 18-3.5-8-8-3.5L21 3Zm0 0-9 10M3 19h5"/>,
  leave: <><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18m-13 5 3 3 5-5"/></>,
  coffee: <><path d="M4 8h13v7a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V8Zm13 1h2a3 3 0 0 1 0 6h-2M3 23h16M7 2v2m5-2v2"/></>,
  ticket: <><path d="M3 6h18v4a2 2 0 0 0 0 4v4H3v-4a2 2 0 0 0 0-4V6Zm13 0v2m0 3v2m0 3v2"/><path d="m7 9 4 3-4 3V9Z"/></>,
  book: <><path d="M12 5v16M3 4h4a6 6 0 0 1 5 2 6 6 0 0 1 5-2h4v15h-4a6 6 0 0 0-5 2 6 6 0 0 0-5-2H3V4Z"/></>,
  learning: <><path d="m2 8 10-5 10 5-10 5L2 8Zm4 2v7a10 10 0 0 0 12 0v-7m4-2v8"/></>,
  sport: <><path d="M2 9v6m3-9v12m14-12v12m3-9v6M5 12h14"/></>,
  device: <><rect x="2" y="4" width="20" height="13" rx="2"/><path d="M8 22h8m-4-5v5"/></>,
  gift: <><rect x="3" y="9" width="18" height="4" rx="1"/><path d="M5 13v8h14v-8M12 9v12M12 9H8a3 3 0 1 1 3-3l1 3Zm0 0h4a3 3 0 1 0-3-3l-1 3Z"/></>,
}

function GiftIcon({ name }: { name: GiftIconName }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>
}

type Choice = { kind: 'gift'; gift: RewardGift } | { kind: 'template'; template: GiftTemplate }
const number = (value: number) => value.toLocaleString('vi-VN')

export function GiftCatalog({ gifts, balance, manager, busy, onConfigure, onOpenGift, onRedeem }: {
  gifts: RewardGift[]
  balance: number
  manager: boolean
  busy: boolean
  onConfigure: (template: GiftTemplate) => void
  onOpenGift: () => void
  onRedeem: (gift: RewardGift) => Promise<boolean>
}) {
  const [search, setSearch] = useState('')
  const [expanded, setExpanded] = useState(false)
  const [choice, setChoice] = useState<Choice | null>(null)
  const detailHeading = useRef<HTMLHeadingElement>(null)
  const opener = useRef<HTMLButtonElement | null>(null)
  const detailRef = useRef<HTMLElement>(null)
  const query = search.trim().toLocaleLowerCase('vi')
  const matches = (title: string, category: string) => `${title} ${category}`.toLocaleLowerCase('vi').includes(query)
  const activeGifts = gifts.filter(gift => gift.active)
  const visibleGifts = activeGifts.filter(gift => matches(gift.title, gift.category))
  const visibleTemplates = giftTemplates.filter(template => (expanded || query || template.featured) && matches(template.title, template.category))
  const currentGift = choice?.kind === 'gift' ? gifts.find(gift => gift.uuid === choice.gift.uuid && gift.active) : undefined
  const selected = choice?.kind === 'template' ? choice.template : currentGift
  const icon = choice?.kind === 'template' ? choice.template.icon : selected ? giftIconFor(selected.title, selected.category) : 'gift'

  useEffect(() => {
    if (choice) detailHeading.current?.focus({ preventScroll: true })
    if (choice && window.matchMedia('(max-width: 760px)').matches) detailRef.current?.scrollIntoView({ block: 'start', behavior: 'instant' })
  }, [choice])

  function closeDetail() {
    setChoice(null)
    requestAnimationFrame(() => opener.current?.focus())
  }

  return <div className="gift-catalog">
    <div className="gift-catalog-toolbar">
      <div><h3>Quà tặng</h3></div>
      <label>Tìm quà<input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Tên hoặc nhóm quà"/></label>
    </div>
    <div className={`gift-catalog-layout${choice ? ' has-detail' : ''}`}>
      {choice && <section className="gift-detail" ref={detailRef} aria-labelledby="gift-detail-title" onKeyDown={event => {
        if (event.key === 'Escape' && !busy) { event.preventDefault(); closeDetail() }
      }}>
        <button type="button" className="gift-detail-close" aria-label="Đóng chi tiết quà" disabled={busy} onClick={closeDetail}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>
        </button>
        {selected ? <>
          <div className={`gift-detail-visual gift-visual--${icon}`}><GiftIcon name={icon}/></div>
          <h3 id="gift-detail-title" ref={detailHeading} tabIndex={-1}>{selected.title}</h3>
          <span className="gift-detail-category">{selected.category}</span>
          <p className="gift-detail-description">{selected.description || 'Liên hệ HR để biết thêm điều kiện nhận quà.'}</p>
          {choice.kind === 'template' ? <>
            <div className="gift-detail-terms"><strong>Quà gợi ý · Chưa mở đổi</strong><p>HR cần đặt số sao, số lượng và điều kiện nhận trước khi mở đổi.</p></div>
            {manager && <button type="button" className="primary-button gift-detail-action" disabled={busy} onClick={() => onConfigure(choice.template)}>Tạo quà từ mẫu</button>}
          </> : currentGift && <>
            <dl className="gift-detail-numbers">
              <div><dt>Số sao để đổi</dt><dd>{number(currentGift.cost)} sao</dd></div>
              <div><dt>Sao của bạn</dt><dd>{number(balance)} sao</dd></div>
              <div><dt>Số quà còn lại</dt><dd>{number(currentGift.stock)}</dd></div>
            </dl>
            <div className="gift-detail-terms"><strong>{currentGift.stock < 1 ? 'Quà đã hết' : balance < currentGift.cost ? `Cần thêm ${number(currentGift.cost - balance)} sao` : 'Sẵn sàng đổi quà'}</strong>
              <p>Gửi yêu cầu sẽ giữ {number(currentGift.cost)} sao và một phần quà chờ HR/CEO duyệt. Hủy hoặc bị từ chối trước khi trao sẽ được hoàn sao.</p>
            </div>
            <button type="button" className="primary-button gift-detail-action" disabled={busy || currentGift.stock < 1 || balance < currentGift.cost} onClick={async () => {
              if (await onRedeem(currentGift)) closeDetail()
            }}>{busy ? 'Đang gửi yêu cầu…' : `Xác nhận đổi ${number(currentGift.cost)} sao`}</button>
          </>}
        </> : <><h3 id="gift-detail-title" ref={detailHeading} tabIndex={-1}>Quà không còn mở đổi</h3><p>Chọn một quà khác trong danh mục hoặc liên hệ HR.</p></>}
      </section>}
      <div className="gift-catalog-main">
        {activeGifts.length > 0 && <section aria-labelledby="available-gifts-heading">
          <div className="gift-section-heading"><h4 id="available-gifts-heading">Quà đang mở đổi</h4><span>{visibleGifts.length} quà</span></div>
          {visibleGifts.length ? <div className="gift-grid">{visibleGifts.map(gift => {
            const giftIcon = giftIconFor(gift.title, gift.category)
            const availability = gift.stock < 1 ? 'Hết quà' : balance < gift.cost ? 'Chưa đủ sao' : 'Có thể đổi'
            return <button type="button" className={`gift-item${choice?.kind === 'gift' && choice.gift.uuid === gift.uuid ? ' is-selected' : ''}`} key={gift.uuid} disabled={busy} aria-label={`Xem quà ${gift.title}`} aria-pressed={choice?.kind === 'gift' && choice.gift.uuid === gift.uuid} onClick={event => {
              opener.current = event.currentTarget; onOpenGift(); setChoice({ kind: 'gift', gift })
            }}>
              <span className={`gift-card-visual gift-visual--${giftIcon}`}><GiftIcon name={giftIcon}/><span className="gift-card-badge">{availability}</span></span>
              <span className="gift-card-content"><span className="gift-card-title">{gift.title}</span><span className="gift-card-category">{gift.category}</span>
                <span className="gift-card-footer"><strong>{number(gift.cost)} sao</strong><span>Còn {number(gift.stock)}</span></span>
              </span>
            </button>
          })}</div> : <p className="gift-no-results">Không có quà đang mở đổi khớp với tìm kiếm.</p>}
        </section>}
        <section aria-labelledby="gift-ideas-heading">
          <div className="gift-section-heading"><h4 id="gift-ideas-heading">Gợi ý quà tặng</h4><span>Chưa mở đổi</span></div>
          <div className="gift-grid">{visibleTemplates.map(template => <button type="button" className={`gift-item gift-item--suggestion${choice?.kind === 'template' && choice.template.id === template.id ? ' is-selected' : ''}`} key={template.id} disabled={busy} aria-label={`Xem gợi ý ${template.title}`} aria-pressed={choice?.kind === 'template' && choice.template.id === template.id} onClick={event => {
            opener.current = event.currentTarget; setChoice({ kind: 'template', template })
          }}>
            <span className={`gift-card-visual gift-visual--${template.icon}`}><GiftIcon name={template.icon}/><span className="gift-card-badge">Gợi ý</span></span>
            <span className="gift-card-content"><span className="gift-card-title">{template.title}</span><span className="gift-card-category">{template.category}</span>
              <span className="gift-card-footer"><span>Xem chi tiết</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M4 12h15m-6-6 6 6-6 6"/></svg></span>
            </span>
          </button>)}</div>
          {!expanded && !query && <button type="button" className="secondary-button gift-show-more" onClick={() => setExpanded(true)}>Xem thêm {giftTemplates.filter(template => !template.featured).length} gợi ý</button>}
        </section>
        {query && !visibleTemplates.length && !visibleGifts.length && <div className="store-empty" role="status"><h4>Không tìm thấy quà</h4><p>Thử tên khác hoặc bỏ tìm kiếm để xem tất cả.</p><button type="button" className="secondary-button" onClick={() => setSearch('')}>Xóa tìm kiếm</button></div>}
      </div>
    </div>
  </div>
}
