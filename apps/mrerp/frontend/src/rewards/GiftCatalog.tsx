import { useEffect, useRef, useState } from 'react'
import { giftIconFor, giftPhotoFor, giftTemplates } from './gift-templates'
import type { GiftTemplate } from './gift-templates'
import { cx } from '../ui/tw'
import { Badge, Button, EmptyState, SearchField, surface } from '../ui/kit'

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
const Star = ({ size = 15 }: { size?: number }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/></svg>

export function GiftCatalog({ wish = '', onWish, gifts, balance, vndPerStar = 1000, manager, busy, onConfigure, onOpenGift, onRedeem }: {
  gifts: RewardGift[]
  balance: number
  vndPerStar?: number
  manager: boolean
  busy: boolean
  onConfigure: (template: GiftTemplate) => void
  onOpenGift: () => void
  onRedeem: (gift: RewardGift) => Promise<boolean>
  /** The gift I save stars for (user 26/12/2026), shown with a progress bar above the list. */
  wish?: string
  onWish?: (gift: RewardGift) => Promise<boolean>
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

  useEffect(() => {
    if (choice) detailHeading.current?.focus({ preventScroll: true })
    if (choice && window.matchMedia('(max-width: 760px)').matches) detailRef.current?.scrollIntoView({ block: 'start', behavior: 'instant' })
  }, [choice])

  function closeDetail() {
    setChoice(null)
    requestAnimationFrame(() => opener.current?.focus())
  }

  const grid = cx('grid gap-4 max-md:gap-3', choice ? 'grid-cols-2 max-[1060px]:grid-cols-1 max-md:grid-cols-2 max-[360px]:grid-cols-1' : 'grid-cols-3 max-[1060px]:grid-cols-2 max-[360px]:grid-cols-1')
  const card = (isSelected: boolean) => cx('gift-item group flex min-w-0 cursor-pointer flex-col overflow-hidden rounded-card! border bg-surface text-left shadow-xs transition-[border-color,box-shadow,transform] duration-150 hover:-translate-y-px hover:shadow-card focus-visible:shadow-ring focus-visible:outline-none! disabled:cursor-wait disabled:opacity-60',
    isSelected ? 'is-selected border-primary ring-2 ring-primary/30' : 'border-line hover:border-line-2')
  const photo = 'block size-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.04] motion-reduce:transition-none'
  const sectionHead = (id: string, title: string, aside: string) => <div className="mb-3 flex items-baseline justify-between gap-4"><h4 id={id} className="text-[15px] font-semibold text-ink">{title}</h4><span className="text-xs whitespace-nowrap text-ink-3 tabular-nums">{aside}</span></div>

  return <div className={cx('gift-catalog min-w-0 p-5 max-md:p-4', surface)}>
    <div className="mb-5 flex flex-wrap items-end justify-between gap-4 max-md:flex-col max-md:items-stretch">
      <div className="grid gap-0.5"><h3 className="text-[17px] font-semibold text-ink">Quà tặng</h3></div>
      <SearchField aria-label="Tìm quà" wrapperClassName="w-64 max-md:w-full" value={search} onChange={event => setSearch(event.target.value)} placeholder="Tên hoặc nhóm quà"/>
    </div>
    <div className={cx('grid items-start gap-6', choice && 'md:grid-cols-[minmax(0,1fr)_330px] max-[1060px]:md:grid-cols-[minmax(0,1fr)_300px] max-[1060px]:gap-4')}>
      {choice && <section ref={detailRef} aria-labelledby="gift-detail-title" onKeyDown={event => {
        if (event.key === 'Escape' && !busy) { event.preventDefault(); closeDetail() }
      }} className="relative row-start-1 min-w-0 scroll-mt-[120px] animate-pop-in rounded-card border border-line bg-surface p-5 shadow-card md:sticky md:top-24 md:col-start-2">
        <Button size="sm" square variant="secondary" icon="close" aria-label="Đóng chi tiết quà" disabled={busy} onClick={closeDetail} className="absolute! top-3 right-3 z-[1] rounded-full!"/>
        {selected ? <>
          <div className="-mx-5 -mt-5 mb-4 aspect-[16/10] overflow-hidden rounded-t-card bg-surface-2"><img className="block size-full object-cover" src={choice.kind === 'template' ? `/gifts/${choice.template.id}.webp` : giftPhotoFor(selected.title, selected.category)} alt="" width={640} height={400}/></div>
          <h3 id="gift-detail-title" ref={detailHeading} tabIndex={-1} className="text-xl leading-tight font-semibold break-words text-ink focus:outline-none!">{selected.title}</h3>
          <span className="mt-1 block text-xs text-ink-3">{selected.category}</span>
          <p className="my-4 text-[13px] leading-relaxed break-words whitespace-pre-wrap text-ink-2">{selected.description || 'Liên hệ HR để biết thêm điều kiện nhận quà.'}</p>
          {choice.kind === 'template' ? <>
            <div className="rounded-ctl border border-line bg-surface-2 p-3.5"><strong className="text-[13px] font-semibold text-ink">Quà gợi ý · Chưa mở đổi</strong><p className="mt-1 text-xs leading-relaxed text-ink-3">HR cần đặt số sao, số lượng và điều kiện nhận trước khi mở đổi.</p></div>
            {manager && <Button variant="primary" size="lg" className="mt-4 w-full" disabled={busy} onClick={() => onConfigure(choice.template)}>Tạo quà từ mẫu</Button>}
          </> : currentGift && <>
            <dl className="divide-y divide-line border-y border-line text-[13px]">
              <div className="flex justify-between gap-3 py-2.5"><dt className="text-ink-3">Số sao để đổi</dt><dd className="font-semibold text-ink tabular-nums">{number(currentGift.cost)} sao <span className="font-normal text-ink-3">≈ {number(currentGift.cost * vndPerStar)}đ</span></dd></div>
              <div className="flex justify-between gap-3 py-2.5"><dt className="text-ink-3">Sao của bạn</dt><dd className="font-semibold text-ink tabular-nums">{number(balance)} sao</dd></div>
              <div className="flex justify-between gap-3 py-2.5"><dt className="text-ink-3">Số quà còn lại</dt><dd className="font-semibold text-ink tabular-nums">{number(currentGift.stock)}</dd></div>
            </dl>
            {(() => {
              const ready = currentGift.stock >= 1 && balance >= currentGift.cost
              return <div className={cx('mt-4 rounded-ctl border p-3.5', ready ? 'border-success/20 bg-success-transparent' : 'border-warning/25 bg-warning-transparent')}>
                <strong className={cx('text-[13px] font-semibold', ready ? 'text-success' : 'text-warning')}>{currentGift.stock < 1 ? 'Quà đã hết' : balance < currentGift.cost ? `Cần thêm ${number(currentGift.cost - balance)} sao` : 'Sẵn sàng đổi quà'}</strong>
                <p className="mt-1 text-xs leading-relaxed text-ink-2">Đổi sẽ giữ {number(currentGift.cost)} sao. Bạn tự mua quà, gửi bill, Kế toán chuyển lại tiền theo bill (tối đa {number(currentGift.cost * vndPerStar)}đ). Hủy trước khi chuyển tiền được hoàn sao.</p>
              </div>
            })()}
            <Button variant="primary" size="lg" className="mt-4 h-auto min-h-11 w-full whitespace-normal" busy={busy} disabled={busy || currentGift.stock < 1 || balance < currentGift.cost} onClick={async () => {
              if (await onRedeem(currentGift)) closeDetail()
            }}>{busy ? 'Đang gửi yêu cầu…' : `Xác nhận đổi ${number(currentGift.cost)} sao`}</Button>
            {onWish && wish !== currentGift.uuid && balance < currentGift.cost && <Button icon="goal" className="mt-2 w-full" disabled={busy} onClick={() => void onWish(currentGift)}>Đặt làm mục tiêu</Button>}
          </>}
        </> : <><h3 id="gift-detail-title" ref={detailHeading} tabIndex={-1} className="pr-10 text-lg font-semibold text-ink focus:outline-none!">Quà không còn mở đổi</h3><p className="mt-1 text-[13px] text-ink-3">Chọn một quà khác trong danh mục hoặc liên hệ HR.</p></>}
      </section>}
      <div className={cx('grid min-w-0 gap-9', choice && 'max-md:row-start-2 md:col-start-1 md:row-start-1')}>
        {activeGifts.length > 0 && <section aria-labelledby="available-gifts-heading">
          {sectionHead('available-gifts-heading', 'Quà đang mở đổi', `${visibleGifts.length} quà`)}
          {visibleGifts.length ? <div className={grid}>{visibleGifts.map(gift => {
            const availability = gift.stock < 1 ? 'Hết quà' : balance < gift.cost ? 'Chưa đủ sao' : 'Có thể đổi'
            const isSelected = choice?.kind === 'gift' && choice.gift.uuid === gift.uuid
            return <button type="button" className={card(isSelected)} key={gift.uuid} disabled={busy} aria-label={`Xem quà ${gift.title}`} aria-pressed={isSelected} onClick={event => {
              opener.current = event.currentTarget; onOpenGift(); setChoice({ kind: 'gift', gift })
            }}>
              <span className={cx('relative block aspect-[16/10] overflow-hidden bg-surface-2', `gift-visual--${giftIconFor(gift.title, gift.category)}`)}><img className={photo} src={giftPhotoFor(gift.title, gift.category)} alt="" loading="lazy" decoding="async" width={640} height={400}/><span className="absolute top-2.5 right-2.5"><Badge tone={gift.stock < 1 ? 'terminated' : balance < gift.cost ? 'probation' : 'active'} className="bg-surface! shadow-xs">{availability}</Badge></span></span>
              <span className="flex flex-1 flex-col p-4 max-md:p-3"><span className="text-[15px] leading-snug font-semibold break-words text-ink">{gift.title}</span><span className="mt-1 mb-4 block text-xs text-ink-3">{gift.category}</span>
                <span className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-xs text-ink-3 tabular-nums"><strong className="inline-flex items-center gap-1 text-lg font-semibold text-ink"><span className="text-warning"><Star/></span>{number(gift.cost)} sao</strong><span>≈ {number(gift.cost * vndPerStar)}đ · Còn {number(gift.stock)}</span></span>
              </span>
            </button>
          })}</div> : <p className="text-[13px] text-ink-3">Không có quà đang mở đổi khớp với tìm kiếm.</p>}
        </section>}
        <section aria-labelledby="gift-ideas-heading">
          {sectionHead('gift-ideas-heading', 'Gợi ý quà tặng', 'Chưa mở đổi')}
          <div className={grid}>{visibleTemplates.map(template => {
            const isSelected = choice?.kind === 'template' && choice.template.id === template.id
            return <button type="button" className={cx(card(isSelected), 'gift-item--suggestion')} key={template.id} disabled={busy} aria-label={`Xem gợi ý ${template.title}`} aria-pressed={isSelected} onClick={event => {
              opener.current = event.currentTarget; setChoice({ kind: 'template', template })
            }}>
              <span className={cx('relative block aspect-[16/10] overflow-hidden bg-surface-2', `gift-visual--${template.icon}`)}><img className={photo} src={`/gifts/${template.id}.webp`} alt="" loading="lazy" decoding="async" width={640} height={400}/><span className="absolute top-2.5 right-2.5"><Badge tone="neutral" dot={false} className="bg-surface! shadow-xs">Gợi ý</Badge></span></span>
              <span className="flex flex-1 flex-col p-4 max-md:p-3"><span className="text-[15px] leading-snug font-semibold break-words text-ink">{template.title}</span><span className="mt-1 mb-4 block text-xs text-ink-3">{template.category}</span>
                <span className="mt-auto flex items-center justify-between gap-2 border-t border-line pt-3 text-xs font-medium text-primary"><span>Xem chi tiết</span><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true" className="transition-transform group-hover:translate-x-0.5"><path d="M4 12h15m-6-6 6 6-6 6"/></svg></span>
              </span>
            </button>
          })}</div>
          {!expanded && !query && <Button className="mt-5" onClick={() => setExpanded(true)}>Xem thêm {giftTemplates.filter(template => !template.featured).length} gợi ý</Button>}
        </section>
        {query && !visibleTemplates.length && !visibleGifts.length && <div role="status" className="rounded-card border border-dashed border-line-2"><EmptyState title="Không tìm thấy quà" description="Thử tên khác hoặc bỏ tìm kiếm để xem tất cả." action={<Button size="sm" onClick={() => setSearch('')}>Xóa tìm kiếm</Button>}/></div>}
      </div>
    </div>
  </div>
}
