import { useCallback, useEffect, useRef, useState } from 'react'
import { request } from '../api'
import type { Session } from '../types'
import { GiftCatalog } from './GiftCatalog'
import type { RewardGift as Gift } from './GiftCatalog'
import { giftPhotoFor, giftTemplates } from './gift-templates'
import { RewardDialog } from './RewardDialog'
import { FundBoard } from './FundBoard'
import { StarHistory } from './StarHistory'
import { CompanyLeaderboard } from './CompanyLeaderboard'
import { StarGiftAdmin } from './StarGiftAdmin'
import { loadStarGifts } from './star-gifts'
import { GivePanel, PaymentsPanel, RedemptionCard, StarSettingsPanel, dayMonth, emptyWallet, vnd, walletOf } from './StarWallets'
import type { Person, Redemption, StarSettings, Wallet, WalletRow } from './StarWallets'
import { AppIcon } from '../components/AppIcon'
import { cx, field } from '../ui/tw'
import { rankLimit } from './ranking-utils'
import { Button, EmptyState, Notice, PageHeader, Select, Skeleton, StatCard, surface } from '../ui/kit'

async function allRedemptions(query='') { const rows:Redemption[]=[]; let url:string|null='/api/v1/rewards/redemptions/'+query; while(url) { const parsed:URL=new URL(url,window.location.origin); const page:{results:Redemption[];next:string|null}=await request<{results:Redemption[];next:string|null}>(parsed.pathname+parsed.search); rows.push(...page.results); url=page.next; } return rows; }
const blank={title:'',description:'',category:'Hằng ngày',cost:0,stock:0,active:false}
const formGrid='store-form grid grid-cols-2 gap-4 max-sm:grid-cols-1'
const checkbox='size-4 accent-primary'

// ADR-0159 (16/12/2026): one star wallet (100 on opening, +50 each month; give and redeem from it); ADR-0151 and bills paid by the payment accountant
// replace the Team allowance and the HR/CEO approve → fulfil flow. The classes rewards-store and store-heading stay for
// theme/winter.css; reward-dialog, reward-management, store-ledger and redemption-item stay for the e2e suites.
export function RewardsWorkspace({session,giveTo}:{session:Session;reviewTarget?:number;/** "Tặng sao" pressed on a post or a wall: the form opens with this person */giveTo?:{who:string;at:number}|null}) {
  // User 02/12/2026: "Đánh giá & Đổi thưởng" also holds Đánh giá nhân sự as a tab beside Đổi thưởng and Bảng xếp hạng.
  const rewards=!!session.capabilities?.includes('rewards_domain.view_rewards')
  const catalog=!!session.capabilities?.includes('rewards_domain.manage_gift_catalog')
  const manager=!!session.capabilities?.includes('rewards_domain.grant_stars_company')
  const me=session.employee_uuid??''
  const [panel,setPanel]=useState(giveTo?'give':'')
  const [tab,setTab]=useState('gifts'),[gifts,setGifts]=useState<Gift[]>([]),[rows,setRows]=useState<Redemption[]>([]),[wallet,setWallet]=useState<Wallet>(emptyWallet)
  const [people,setPeople]=useState<Person[]>([]),[settings,setSettings]=useState<StarSettings>({monthly_give:50,vnd_per_star:1000,opening_stars:100}),[wallets,setWallets]=useState<WalletRow[]>([])
  const [error,setError]=useState(''),[success,setSuccess]=useState(''),[busy,setBusy]=useState(false),[loading,setLoading]=useState(rewards)
  const [form,setForm]=useState(blank),[edit,setEdit]=useState('')
  const giftTitleInput=useRef<HTMLInputElement>(null)
  const key=useRef(crypto.randomUUID()),giveKey=useRef(crypto.randomUUID())
  const load=useCallback(async()=>{setLoading(true);setError('');try{const [g,r,w,p,s,ws]=await Promise.all([request<Gift[]>('/api/v1/rewards/gifts/'),allRedemptions(),loadStarGifts().catch(()=>undefined).then(()=>request<Wallet>('/api/v1/rewards/wallet/')),request<Person[]>('/api/v1/rewards/give-audience/'),request<StarSettings>('/api/v1/rewards/star-settings/'),manager?request<WalletRow[]>('/api/v1/rewards/wallets/'):Promise.resolve([])]);setGifts(g);setRows(r);setWallet(w);setPeople(p);setSettings(s);setWallets(ws)}catch(e){setError(e instanceof Error?e.message:'Không tải được phần thưởng.')}finally{setLoading(false)}},[manager])
  useEffect(()=>{if(rewards)void load()},[load,rewards])
  useEffect(()=>{if(panel==='manage')giftTitleInput.current?.focus()},[panel])
  async function run(action:()=>Promise<unknown>,message:string){setBusy(true);setError('');setSuccess('');try{await action();setSuccess(message);await load();return true}catch(e){setError(e instanceof Error?e.message:'Không thực hiện được thao tác.');return false}finally{setBusy(false)}}
  const post=(url:string,data:unknown)=>request('/api/v1/rewards/'+url,{method:'POST',body:JSON.stringify(data)})
  const decide=(r:Redemption,action:string,note:string)=>run(()=>post(`redemptions/${r.uuid}/decision/`,{action,note}),action==='pay'?'Đã xác nhận chuyển tiền.':'Đã cập nhật đơn.')
  const sendBill=(r:Redemption,body:FormData)=>run(()=>request(`/api/v1/rewards/redemptions/${r.uuid}/bill/`,{method:'POST',body}),'Đã gửi bill cho Kế toán.')
  // ADR-0169: the Quỹ tab, only for people the server lets in.
  const funds=!!wallet.sees_funds
  // User 18/12/2026: drop the Đánh giá nhân sự tab.
  const tabs=[...(rewards?[['gifts','Đổi thưởng','rewards'],['ranking','Bảng xếp hạng','chart']]:[]),...(funds?[['funds','Quỹ','coins']]:[])] as [string,string,Parameters<typeof AppIcon>[0]['name']][]
  const panelTitles:Record<string,string>={give:'Tặng sao',balance:'Lịch sử sao',mine:'Đơn đổi quà của tôi',payments:'Chuyển tiền đổi quà',manage:'Quản lý quà',settings:'Cài đặt sao',stargifts:'Quà tặng sao'}
  const mine=rows.filter(r=>r.employee===me)
  const lastBank=mine.find(r=>r.bank_account)
  const openGifts=gifts.filter(g=>g.active).length
  const myOpen=mine.filter(r=>['pending','approved','bill_submitted'].includes(r.status)).length
  const toPay=rows.filter(r=>r.status==='bill_submitted').length
  const one=walletOf(wallet)
  const wished=gifts.find(g=>g.uuid===wallet.wish&&g.active)
  const notices=<>{error&&<Notice>{error}</Notice>}{success&&<Notice tone="success">{success}</Notice>}</>
  const menuItem='flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-lg! px-2.5 text-left text-[13.5px] font-medium whitespace-nowrap text-ink-2 hover:bg-surface-2 hover:text-ink'
  return <section className="tw rewards-store grid min-w-0 grid-cols-1 content-start gap-5 pb-12" aria-busy={busy||loading}>
    <div className="store-heading flex flex-col justify-end">
      <PageHeader title="Sao và đổi thưởng" crumbs={['MRERP','Công ty']}/>
    </div>
    {rewards&&<div className="grid grid-cols-4 gap-4 max-xl:grid-cols-2 max-sm:gap-2.5">
      <StatCard icon="star" label="Ví sao" srLabel="sao trong ví" tone="warning" loading={loading} value={one.balance.toLocaleString('vi-VN')} hint={`≈ ${vnd(one.vnd)} · tặng và đổi quà`}/>
      <StatCard icon="sparkle" label="Cộng tháng sau" srLabel="sao được cộng tháng sau" tone="primary" loading={loading} value={`+${one.monthly.toLocaleString('vi-VN')}`} hint={`${one.next_on?`Ngày ${dayMonth(one.next_on)}`:'Đầu tháng'}`} onClick={()=>setPanel('give')}/>
      <StatCard icon="lock" label="Đang giữ đổi quà" srLabel="sao đang giữ" tone="info" loading={loading} value={one.held.toLocaleString('vi-VN')} hint="Hoàn lại nếu đơn bị hủy"/>
      {wallet.sees_payments
        ?<StatCard icon="receipt" label="Chờ chuyển tiền" srLabel="bill chờ chuyển tiền" tone={toPay?'danger':'neutral'} loading={loading} value={toPay} hint="Bill nhân sự đã gửi" onClick={()=>setPanel('payments')}/>
        :<StatCard icon="requests" label="Đơn của tôi" srLabel="đơn đang xử lý" tone="neutral" loading={loading} value={myOpen} hint={`${openGifts} quà đang mở đổi`} onClick={()=>setPanel('mine')}/>}
    </div>}
    {rewards&&!loading&&wished&&<div className={cx(surface,'flex items-center gap-4 p-3 pr-4 max-sm:flex-wrap')} data-testid="wish">
      <img src={giftPhotoFor(wished.title,wished.category)} alt="" width={96} height={60} className="h-[60px] w-24 shrink-0 rounded-lg object-cover"/>
      <div className="grid min-w-0 flex-1 gap-1.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3"><b className="truncate text-sm font-semibold text-ink">Mục tiêu: {wished.title}</b>
          <span className="text-[13px] text-ink-2 tabular-nums">{Math.min(one.balance,wished.cost).toLocaleString('vi-VN')} / {wished.cost.toLocaleString('vi-VN')} sao · {one.balance>=wished.cost?'Đủ sao rồi':`còn thiếu ${(wished.cost-one.balance).toLocaleString('vi-VN')} sao`}</span></div>
        <div className="h-2.5 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-label={`Tiến độ tới ${wished.title}`} aria-valuemin={0} aria-valuemax={wished.cost} aria-valuenow={Math.min(one.balance,wished.cost)}><div className="h-full rounded-full bg-warning transition-[width] duration-700" style={{width:`${Math.min(100,one.balance/wished.cost*100)}%`}}/></div>
      </div>
      <Button size="sm" variant="ghost" disabled={busy} onClick={()=>void run(()=>post('wish/',{gift_uuid:null}),'Đã bỏ mục tiêu.')}>Bỏ</Button>
    </div>}
    <div className="flex flex-wrap items-center justify-between gap-3">
      {/* User 18/12/2026: the tabs were too faint; filled accent for the open one, clear bordered buttons for the rest. */}<nav className="inline-flex max-w-full items-center gap-2 overflow-x-auto" aria-label="Sao và đổi thưởng">{tabs.map(([id,title,icon])=><button key={id} type="button" disabled={busy} aria-current={tab===id?'page':undefined} onClick={()=>setTab(id)}
        className={cx('inline-flex h-10 shrink-0 cursor-pointer items-center gap-2 rounded-ctl! border px-4 text-[14px] font-semibold whitespace-nowrap shadow-xs transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-60 max-sm:px-3',tab===id?'border-primary bg-primary text-[var(--on-primary,#fff)]':'border-line-2 bg-surface text-ink-2 hover:border-primary hover:bg-primary-transparent hover:text-primary')}><AppIcon name={icon} size={17}/>{title}</button>)}</nav>
      {tab==='gifts'&&<div className="reward-toolbar flex flex-wrap items-center gap-2">
        <Button size="sm" variant="primary" icon="star" onClick={()=>setPanel('give')}>Tặng sao</Button>
        <Button size="sm" icon="receipt" onClick={()=>setPanel('mine')}>Đơn của tôi{myOpen?` (${myOpen})`:''}</Button>
        {wallet.sees_payments&&<Button size="sm" icon="coins" onClick={()=>setPanel('payments')}>Chuyển tiền{toPay?` (${toPay})`:''}</Button>}
        <Button size="sm" icon="star" variant="ghost" onClick={()=>setPanel('balance')}>Lịch sử sao</Button>
        {(manager||catalog)&&<details className="reward-management group relative">
          <summary className="inline-flex h-8 cursor-pointer list-none items-center gap-1.5 rounded-ctl border border-line-2 bg-surface px-2.5 text-[13px] font-medium text-ink shadow-xs select-none hover:bg-surface-2 group-open:bg-surface-2 [&::-webkit-details-marker]:hidden">Quản lý<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" className="opacity-60 transition-transform group-open:rotate-180"><path d="m6 9 6 6 6-6"/></svg></summary>
          <div className="absolute top-[calc(100%+6px)] right-0 z-30 grid min-w-[200px] animate-pop-in gap-0.5 rounded-xl border border-line bg-surface p-1.5 shadow-pop max-sm:right-auto max-sm:left-0">
            {catalog&&<button type="button" className={menuItem} onClick={()=>{setEdit('');setForm(blank);setPanel('manage')}}><AppIcon name="rewards" size={16}/>Quản lý quà</button>}
            {catalog&&<button type="button" className={menuItem} onClick={()=>setPanel('stargifts')}><AppIcon name="sparkle" size={16}/>Quà tặng sao</button>}
            {manager&&<button type="button" className={menuItem} onClick={()=>setPanel('settings')}><AppIcon name="settings" size={16}/>Cài đặt sao</button>}
          </div>
        </details>}
      </div>}
    </div>
    {tab==='ranking'&&<CompanyLeaderboard viewer={session.employee_uuid} limit={rankLimit(session)}/>}
    {tab==='funds'&&funds&&<FundBoard manage={!!wallet.manages_funds}/>}
    {tab==='gifts'&&<>
      {error&&<Notice><span className="flex flex-wrap items-center justify-between gap-2">{error}<Button size="xs" variant="danger-soft" onClick={()=>void load()}>Tải lại</Button></span></Notice>}{success&&<Notice tone="success">{success}</Notice>}
      {loading?<div className={cx(surface,'grid gap-4 p-5')} role="status"><span className="sr-only">Đang tải phần thưởng…</span><Skeleton className="h-6 w-40"/><div className="grid grid-cols-3 gap-4 max-[1060px]:grid-cols-2">{[0,1,2].map(k=><Skeleton key={k} className="h-56 rounded-card"/>)}</div></div>:<>
        {tab==='gifts'&&<GiftCatalog wish={wallet.wish??''} onWish={gift=>run(()=>post('wish/',{gift_uuid:gift.uuid}),`Đã đặt ${gift.title} làm mục tiêu.`)} gifts={gifts} balance={one.balance} vndPerStar={wallet.vnd_per_star} manager={catalog} busy={busy}
          onConfigure={template=>{setEdit('');setForm({...blank,title:template.title,category:template.category,description:template.description});setPanel('manage')}}
          onOpenGift={()=>{key.current=crypto.randomUUID()}}
          onRedeem={async gift=>{const ok=await run(async()=>{await post('redemptions/',{gift_uuid:gift.uuid,expected_cost:gift.cost,request_key:key.current});key.current=crypto.randomUUID()},'Đã giữ sao. Mua quà xong thì gửi bill ở đây.');if(ok)setPanel('mine');return ok}}/>}
      </>}
    </>}
    {panel&&<RewardDialog title={panelTitles[panel]} busy={busy} onClose={()=>setPanel('')}>
      {notices}
      {panel==='stargifts'&&catalog&&<StarGiftAdmin busy={busy} onAdd={body=>run(()=>request('/api/v1/rewards/gift-kinds/',{method:'POST',body}),'Đã thêm quà.')} onRemove={id=>run(()=>request(`/api/v1/rewards/gift-kinds/${id}/`,{method:'DELETE'}),'Đã xóa quà.')}/>}
      {panel==='give'&&<GivePanel wallet={wallet} people={people} busy={busy} myName={session.display_name??''} preset={giveTo?.who} onGive={(to,amount,message,show)=>run(async()=>{await post('give/',{recipient_uuid:to.uuid,amount,message,show_as:show.as,nickname:show.as==='nick'?show.nick.trim():'',reason:show.reason,request_key:giveKey.current});giveKey.current=crypto.randomUUID()},`Đã tặng ${amount} sao cho ${to.display_name}.`)}/>}
      {panel==='balance'&&<StarHistory/>}
      {panel==='mine'&&<section className="grid gap-3"><h3>Đơn đổi quà của tôi</h3>
        <p className="text-[13px] text-ink-2">Mua quà xong, chụp bill và gửi ở đây. Kế toán chuyển {vnd(wallet.vnd_per_star)} cho mỗi sao, theo số tiền trên bill.</p>
        {!mine.length&&<EmptyState icon="rewards" title="Chưa có đơn đổi quà."/>}
        {mine.map(r=><RedemptionCard key={r.uuid} row={r} me={me} wallet={wallet} last={lastBank} busy={busy} showName={false} onBill={sendBill} onDecide={decide}/>)}
      </section>}
      {panel==='payments'&&<PaymentsPanel rows={rows} me={me} wallet={wallet} busy={busy} onBill={sendBill} onDecide={decide}/>}
      {panel==='settings'&&<StarSettingsPanel settings={settings} wallets={wallets} busy={busy}
        onSave={next=>run(()=>request('/api/v1/rewards/star-settings/',{method:'PUT',body:JSON.stringify(next)}),'Đã lưu cài đặt sao.')}
        onAdjust={(who,amount,reason)=>run(()=>post('stars/grant/',{employee_uuid:who.uuid,amount,reason,idempotency_key:crypto.randomUUID()}),`Đã điều chỉnh ví sao của ${who.display_name}.`)}/>}
      {panel==='manage'&&<section className="grid gap-4"><h3>{edit?'Chỉnh sửa quà':'Thêm quà vào danh mục'}</h3>
        <label className={field.label}>Gợi ý quà<Select wrapperClassName="w-full" className={field.select} value="" onChange={e=>{const template=giftTemplates.find(item=>item.id===e.target.value);if(template)setForm({...form,title:template.title,category:template.category,description:template.description})}}><option value="">Chọn gợi ý hoặc tự nhập</option>{giftTemplates.map(template=><option key={template.id} value={template.id}>{template.title}</option>)}</Select><span className={field.hint}>Điền sẵn tên, nhóm và mô tả từ một gợi ý.</span></label>
        <form className={cx(formGrid,'rounded-card border border-line bg-surface-2 p-4')} onSubmit={e=>{e.preventDefault();void run(async()=>{await request(`/api/v1/rewards/gifts/${edit?`${edit}/`:''}`,{method:edit?'PATCH':'POST',body:JSON.stringify({...form,...(edit?{updated_at:gifts.find(g=>g.uuid===edit)?.updated_at}:{})})});setForm(blank);setEdit('')},'Đã lưu quà.')}}>
          <label className={field.label}>Tên quà<input className={field.input} ref={giftTitleInput} data-dialog-focus required maxLength={180} value={form.title} onChange={e=>setForm({...form,title:e.target.value})}/></label>
          <label className={field.label}>Nhóm quà<input className={field.input} required maxLength={80} value={form.category} onChange={e=>setForm({...form,category:e.target.value})}/></label>
          <label className={cx(field.label,'col-span-full')}>Mô tả / điều kiện nhận<textarea className={field.textarea} maxLength={3000} value={form.description} onChange={e=>setForm({...form,description:e.target.value})}/></label>
          <label className={field.label}>Số sao để đổi<input className={cx(field.input,'tabular-nums')} required type="number" min={1} max={1000000} value={form.cost} onChange={e=>setForm({...form,cost:Number(e.target.value)})}/></label>
          <label className={field.label}>Số lượng còn có thể đổi<input className={cx(field.input,'tabular-nums')} required type="number" min={0} max={1000000} value={form.stock} onChange={e=>setForm({...form,stock:Number(e.target.value)})}/></label>
          <label className="store-check col-span-full inline-flex cursor-pointer items-center gap-2 text-[13px] font-medium text-ink"><input className={checkbox} type="checkbox" checked={form.active} onChange={e=>setForm({...form,active:e.target.checked})}/>Mở đổi</label>
          <div className="col-span-full flex flex-wrap gap-2"><Button type="submit" variant="primary" disabled={busy}>Lưu quà</Button>{edit&&<Button variant="ghost" onClick={()=>{setEdit('');setForm(blank)}}>Hủy chỉnh sửa</Button>}</div>
        </form>
        <h3 className="mt-2 text-[15px] font-semibold text-ink">Danh mục quản lý</h3>
        {gifts.length===0?<EmptyState icon="rewards" title="Chưa có quà nào trong danh mục."/>:<div className="overflow-hidden rounded-card border border-line">{gifts.map(g=><article className={cx('store-ledger flex items-center justify-between gap-4 border-b border-line px-4 py-3 last:border-b-0',edit===g.uuid?'bg-primary-transparent':'hover:bg-surface-2')} key={g.uuid}>
          <span className="grid min-w-0 flex-1"><strong className="truncate text-sm font-semibold text-ink">{g.title}</strong><small className="text-xs text-ink-3 tabular-nums">{g.cost} sao · Còn {g.stock} · {g.active?'Đang mở':'Đang ẩn'}</small></span>
          <Button size="sm" icon="edit" disabled={busy} onClick={()=>{setEdit(g.uuid);setForm(g)}}>Sửa quà</Button>
        </article>)}</div>}
      </section>}
    </RewardDialog>}
  </section>
}
