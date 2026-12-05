import { useEffect, useRef, useState } from 'react'
import { giftIconFor, giftPhotoFor, giftTemplates } from './gift-templates'
import type { GiftTemplate } from './gift-templates'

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
          <div className={`gift-detail-visual gift-detail-photo gift-visual--${icon}`}><img src={choice.kind === 'template' ? `/gifts/${choice.template.id}.webp` : giftPhotoFor(selected.title, selected.category)} alt="" width={640} height={400}/></div>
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
              <span className={`gift-card-visual gift-visual--${giftIcon}`}><img src={giftPhotoFor(gift.title, gift.category)} alt="" loading="lazy" decoding="async" width={640} height={400}/><span className="gift-card-badge">{availability}</span></span>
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
            <span className={`gift-card-visual gift-visual--${template.icon}`}><img src={`/gifts/${template.id}.webp`} alt="" loading="lazy" decoding="async" width={640} height={400}/><span className="gift-card-badge">Gợi ý</span></span>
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
