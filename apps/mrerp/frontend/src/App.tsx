import { RequiredPasswordChange } from './components/RequiredPasswordChange'
import { RequiredProfile } from './profile/RequiredProfile'
import { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import './App.css'
import { api } from './api'
import { Login } from './components/Login'
import { ProjectProgress } from './components/ProjectProgress'
import { PeopleWorkspace } from './people/PeopleWorkspace'
import { LeaveWorkspace } from './leave/LeaveWorkspace'
import { PushPrompt } from './push/PushPrompt'
import { forgetPhone, usePush } from './push/push'
import { ProfileWorkspace } from './profile/ProfileWorkspace'
import { startScreenOf } from './profile/startScreens'
import { AdminWorkspace } from './admin/AdminWorkspace'
import { ProductBar, ProductSwitcher } from './components/ProductSwitcher'
import { SsoGate, readSsoRequest } from './components/SsoGate'
import { QuickCreate, QuickFind, type Screen } from './components/TopTools'
import { FeedWorkspace } from './feed/FeedWorkspace'
import { WallWorkspace } from './feed/WallWorkspace'
import { CalendarWorkspace } from './calendar/CalendarWorkspace'
import { TaskBoardWorkspace } from './taskboard/TaskBoardWorkspace'
import { AppIcon } from './components/AppIcon'
import { chatApi, watch as watchChat } from './chat/api'
import { newcomers, play } from './sound/sound'
import type { ChatPlace } from './chat/ChatWorkspace'
import { GlobalNotifications } from './components/GlobalNotifications'
import { ViewAsBanner, ViewAsControl } from './components/ViewAsControl'
import { Select } from './ui/kit'
import { SettingsMenu, type Theme } from './components/SettingsMenu'
import { WinterEffect } from './components/WinterEffect'
import { SpringEffect } from './components/SpringEffect'
import { setMode, useAppearance } from './theme/appearance'
import { EFFECT_KEY, readEffect, type Effect } from './components/effect'
import { UserMenu } from './components/UserMenu'
import { Toaster } from './ui/kit'
import { SettingsWorkspace } from './settings/SettingsWorkspace'
import { RecruitmentWorkspace } from './recruitment/RecruitmentWorkspace'
import { RewardsWorkspace } from './rewards/RewardsWorkspace'
import { RequestsWorkspace } from './requests/RequestsWorkspace'
import './crm/crm.css'
import { CRMApp } from './crm/CRMApp'
import type { Session } from './types'
import { screen } from './ui/screen'
import { dropKept, readKept, writeKept } from './ui/kept'
import { loadAvatarPhotos, refreshAvatarPhotos } from './ui/avatarPhotos'
// ADR-0146: Ghi chú carries the Tiptap editor, so it loads only when opened.
const DocsWorkspace = screen(() => import('./docs/DocsWorkspace').then((m) => m.DocsWorkspace))
const ClockMine = screen(() => import('./clock/ClockMine').then((m) => m.ClockMine))
const ClockReview = screen(() => import('./clock/ClockReview').then((m) => m.ClockReview))
import type { ReportGoal } from './reports/checkinGoal'
import { deskApi, type DeskRole } from './reports/deskApi'
const ReportDesk = screen(() => import('./reports/ReportDesk').then((m) => m.ReportDesk))
const ChatWorkspace = screen(() => import('./chat/ChatWorkspace').then((m) => m.ChatWorkspace))
const NotesWorkspace = screen(() => import('./notes/NotesWorkspace').then((m) => m.NotesWorkspace))
const FeedbackWorkspace = screen(() => import('./feedback/FeedbackWorkspace').then((m) => m.FeedbackWorkspace))
const PayrollWorkspace = screen(() => import('./payroll/PayrollWorkspace').then((m) => m.PayrollWorkspace))
const MyGiftInbox = screen(() => import('./rewards/GiftInbox').then((m) => m.MyGiftInbox), true)
const MyGiftStream = screen(() => import('./rewards/GiftStream').then((m) => m.MyGiftStream), true)
const MyPayslip = screen(() => import('./payroll/MyPayslip').then((m) => m.MyPayslip))

// 'tasks' and 'performance' are only names in links: openTab turns them into 'taskboard' and 'rewards'.
const TABS = ['feed', 'people', 'leave', 'progress', 'profile', 'admin', 'settings', 'recruitment', 'documents', 'rewards', 'requests', 'calendar', 'taskboard', 'notes', 'reports', 'clock', 'clockreview', 'payroll', 'mypay', 'feedback', 'chat', 'wall'] as const
type Tab = typeof TABS[number] | 'tasks' | 'performance'
/** ADR-0213: the screen open before F5. A wall also needs whose it is; an unknown value is ignored. */
function keptScreen(who: string): { tab: Tab; who: string; from: Tab } | null {
  const old = readKept(who, 'screen') as { tab?: unknown; who?: unknown; from?: unknown } | undefined
  const known = (value: unknown) => TABS.find(key => key === value)
  const tab = known(old?.tab), wall = typeof old?.who === 'string' ? old.who : ''
  return tab && (tab !== 'wall' || wall) ? { tab, who: wall, from: known(old?.from) ?? 'feed' } : null
}

function Workspace({ session, theme, onThemeChange, onLogout, onSwitchSession }: { session: Session; theme: Theme; onThemeChange: (theme: Theme) => void; onLogout: () => void; onSwitchSession: (session: Session) => void }) {
  // User 04/12/2026: the winter effect is a per-browser choice beside the theme, on until switched off.
  const [effect, setEffect] = useState<Effect>(readEffect)
  const changeEffect = (next: Effect) => { setEffect(next); try { window.localStorage.setItem(EFFECT_KEY, next) } catch { /* this page only */ } }
  // User 16/12/2026: spring (falling cherry petals) is the other season; one at a time.
  const winter = effect === 'winter' ? <WinterEffect /> : effect === 'spring' ? <SpringEffect /> : null
  useEffect(() => { document.documentElement.dataset.effect = effect }, [effect])
  const isCRM = /^\/crm(?:\/|$)/.test(window.location.pathname)
  const me = session.employee_uuid ?? ''
  const [kept] = useState(() => isCRM ? null : keptScreen(me))
  const [tab, setTab] = useState<Tab>(() => { const view = new URLSearchParams(window.location.search).get('workspace'); if (kept) return kept.tab; return view === 'profile' || view === 'settings' || view === 'people' || view === 'calendar' || view === 'taskboard' || view === 'notes' || view === 'reports' || view === 'documents' || view === 'feedback' ? view : startScreenOf(session.start_screen) })
  const push = usePush(session) // ADR-0184
  const [switchingPersona, setSwitchingPersona] = useState(false)
  const [personaError, setPersonaError] = useState('')
  const [leaveTarget, setLeaveTarget] = useState<{uuid:string;revision:number}|null>(null)
  const [leaveNew, setLeaveNew] = useState<{ at: number; kind: 'leave' | 'late' }>({ at: 0, kind: 'leave' }) // "Xin nghỉ" / "Xin đến muộn" from Chấm công → open the form
  const [requestTarget, setRequestTarget] = useState<{uuid:string;revision:number}|null>(null)
  // ADR-0195: a person's wall, opened from a name anywhere; "Nhắn tin" there opens the private conversation.
  const [wall, setWall] = useState<{ who: string; greet: string; at: number; from: Tab; stars?: boolean; chat?: ChatPlace } | null>(() => tab === 'wall' && kept ? { who: kept.who, greet: '', at: 0, from: kept.from } : null)
  useEffect(() => {
    if (isCRM) return
    writeKept(me, 'screen', { tab, who: tab === 'wall' ? wall?.who : undefined, from: tab === 'wall' ? wall?.from : undefined })
    return () => dropKept(me, 'screen')
  }, [tab, wall, me, isCRM])
  const [giveTo, setGiveTo] = useState<{ who: string; at: number } | null>(null) // "Tặng sao" on a post or a wall
  const [giftSignal, setGiftSignal] = useState('') // unread star gifts, told by the bell
  const [chatWith, setChatWith] = useState<{ code: string; at: number } | null>(null)
  const [chatBack, setChatBack] = useState<ChatPlace | null>(null)
  const openWall = (who: string, greet = '', stars = false, chat?: ChatPlace) => { setWall(was => ({ who, greet, stars, chat: tab === 'wall' ? was?.chat : chat, at: Date.now(), from: tab === 'wall' ? was?.from ?? 'feed' : tab })); setTab('wall'); setNavOpen(false); window.scrollTo({ top: 0 }) }
  const [feedbackTarget, setFeedbackTarget] = useState<{uuid:string;revision:number}|null>(null)
  const [docTarget, setDocTarget] = useState<{uuid:string;revision:number}|null>(null)
  const [reportTarget, setReportTarget] = useState<(ReportGoal&{revision:number})|null>(null)
  // User 02/12/2026: Đánh giá nhân sự is a tab of "Đánh giá & Đổi thưởng"; links to it open that tab.
  const [reviewTarget, setReviewTarget] = useState(0)
  const rewards = !!session.capabilities?.includes('rewards_domain.view_rewards')
  // ADR-0154: HR/CEO review phone clock-ins; Leaders see their Teams' "Hôm nay" (the server re-checks both).
  const clockReviewer = session.rank === 'ceo' || !!session.capabilities?.includes('people_domain.view_hr_detail')
  const clockViewer = clockReviewer || !!session.capabilities?.includes('leave_domain.view_team_actual_attendance')
  const openTab = (next: typeof tab) => { setChatBack(null); if (next === 'tasks') { setTab('taskboard'); return } if (next === 'performance') { setReviewTarget(Date.now()); setTab('rewards') } else { if (next === 'rewards') setReviewTarget(0); setTab(next) } }

  async function switchPersona(username: string) {
    if (!username || username === session.username) return
    setSwitchingPersona(true)
    setPersonaError('')
    try {
      onSwitchSession(await api.switchPersona(username))
    } catch (reason) {
      setPersonaError(reason instanceof Error ? reason.message : 'Không chuyển được persona debug.')
    } finally {
      setSwitchingPersona(false)
    }
  }

  const giveStars = (who: string) => { setGiveTo({ who, at: Date.now() }); openTab('rewards') }
  const pageTitle = tab === 'wall' ? 'Trang cá nhân' : tab === 'chat' ? 'Tin nhắn' : tab === 'performance' ? 'Đánh giá nhân sự' : tab === 'feed' ? 'Bảng tin' : tab === 'tasks' ? 'Giao việc & Tiến độ' : tab === 'people' ? 'Nhân sự' : tab === 'leave' ? 'Nghỉ & Công' : tab === 'profile' ? 'Hồ sơ của tôi' : tab === 'admin' ? 'Quản trị' : tab === 'settings' ? 'Cài đặt cá nhân' : tab === 'recruitment' ? 'Tuyển dụng' : tab === 'documents' ? 'Tài liệu' : tab === 'rewards' ? 'Sao và đổi thưởng' : tab === 'requests' ? 'Yêu cầu' : tab === 'calendar' ? 'Lịch' : tab === 'taskboard' ? 'Quản lý Task' : tab === 'reports' ? 'Báo cáo' : tab === 'notes' ? 'Ghi chú' : tab === 'clock' ? 'Chấm công' : tab === 'clockreview' ? 'Quản lý chấm công' : tab === 'payroll' ? 'Bảng lương' : tab === 'mypay' ? 'Lương của tôi' : tab === 'feedback' ? 'Góp ý & Báo lỗi' : 'Tiến độ dự án'
  const payrollManager = session.rank === 'ceo' || !!session.capabilities?.includes('people_domain.manage_payroll')
  // These workspaces draw their own heading; the others get the page title as the bar's <h1>.
  const titled = !['wall', 'chat', 'feed', 'people', 'performance', 'rewards', 'recruitment', 'documents', 'requests', 'payroll', 'mypay'].includes(tab)
  const [navOpen, setNavOpen] = useState(false)
  // User 02/12/2026: the sidebar can fold to an icon rail; a per-viewer convenience kept in this browser only.
  // User 24/12/2026: the button sits at the vertical middle of the menu edge; the menu folds and unfolds only via the button.
  const [folded, setFolded] = useState(() => { try { return window.localStorage.getItem('erp-sidebar-rail') === '1' } catch { return false } })
  // User 24/12/2026: from 768px (a small Mac window, a tablet) the menu stays at the left as an icon rail; below that it is the phone frame.
  const [wide, setWide] = useState(() => window.matchMedia('(min-width: 768px)').matches)
  const [big, setBig] = useState(() => window.matchMedia('(min-width: 1024px)').matches)
  const [midOpen, setMidOpen] = useState(false)
  const narrow = big ? folded : !midOpen
  const rail = wide && narrow
  // The phone's bottom bar folds away like the menu does on a computer; this phone remembers it.
  const [barHidden, setBarHidden] = useState(() => { try { return window.localStorage.getItem('erp-tabbar-hidden') === '1' } catch { return false } })
  const hideBar = (hidden: boolean) => { setBarHidden(hidden); try { window.localStorage.setItem('erp-tabbar-hidden', hidden ? '1' : '0') } catch { /* this page only */ } }
  // Unread conversations (muted ones left out) for the bar and the menu: asked when the server says something changed,
  // once a minute and on every change of screen. A conversation with more unread than before plays the message sound
  // (user 26/12/2026), unless the person is looking at Tin nhắn right now.
  const [unread, setUnread] = useState(0)
  const tabNow = useRef(tab), askUnread = useRef<() => void>(() => undefined)
  useEffect(() => { tabNow.current = tab; askUnread.current() }, [tab])
  useEffect(() => {
    if (isCRM) return
    let live = true
    const more = newcomers<number>()
    const load = () => { chatApi.conversations().then(list => {
      if (!live) return
      const loud = list.filter(item => !item.muted)
      setUnread(loud.reduce((sum, item) => sum + item.unread, 0))
      const grew = more(new Map(loud.map(item => [item.id, item.unread])), (was = 0, is) => is > was)
      if (grew && !(tabNow.current === 'chat' && !document.hidden && document.hasFocus())) play('message')
    }).catch(() => undefined) }
    askUnread.current = load
    load()
    const stop = watchChat(load, { hidden: true, every: 60000 })
    return () => { live = false; askUnread.current = () => undefined; stop() }
  }, [isCRM])
  // The phone's status bar takes the colour of the page, light or dark.
  useEffect(() => { const meta = document.querySelector('meta[name=theme-color]'); if (meta) meta.setAttribute('content', getComputedStyle(document.body).backgroundColor) }, [theme])
  const sheetDrag = useRef(0)
  const toggleRail = () => { if (!big) { setMidOpen(v => !v); return } setFolded(v => { try { window.localStorage.setItem('erp-sidebar-rail', v ? '0' : '1') } catch { /* this page only */ } return !v }) }
  useEffect(() => {
    const query = window.matchMedia('(min-width: 768px)'), large = window.matchMedia('(min-width: 1024px)'), change = () => { setWide(query.matches); setBig(large.matches); setNavOpen(false) }
    query.addEventListener('change', change); large.addEventListener('change', change)
    return () => { query.removeEventListener('change', change); large.removeEventListener('change', change) }
  }, [])
  useEffect(() => {
    if (!navOpen) return
    const esc = (event: KeyboardEvent) => { if (event.key === 'Escape') setNavOpen(false) }
    const before = document.body.style.overflow
    document.body.style.overflow = 'hidden'; document.addEventListener('keydown', esc)
    return () => { document.body.style.overflow = before; document.removeEventListener('keydown', esc) }
  }, [navOpen])
  const go = (next: typeof tab) => { openTab(next); setNavOpen(false) }
  // Dreams ERP template (local branch only): menu items as in the template's sidebar, dark tile when open.
  // Báo cáo: what it is for this person, and how many reports are still owed today (the menu keeps the number until sent).
  const [role, setRole] = useState<DeskRole>({ count: 0, owes: session.rank !== 'ceo', leads: session.rank === 'leader' || session.rank === 'ceo', reads: false })
  const countDue = () => { deskApi.role().then(setRole).catch(() => {}) }
  useEffect(countDue, [])
  // ADR-0179: avatars of everyone, ERP and CRM alike; without them the initials stay.
  useEffect(() => {
    loadAvatarPhotos().catch(() => undefined)
    document.addEventListener('visibilitychange', refreshAvatarPhotos)
    return () => document.removeEventListener('visibilitychange', refreshAvatarPhotos)
  }, [])
  const navButton = (key: typeof tab, icon: Parameters<typeof AppIcon>[0]['name'], label: string) =>
    <button key={key} type="button" title={rail ? label : undefined} className={`dx-nav-item relative flex w-full items-center gap-2 rounded-lg border-0 px-[10px] py-[7px] text-left text-sm font-medium transition-colors duration-150 max-md:h-12 max-md:shrink-0 max-md:gap-3 max-md:rounded-xl max-md:px-3 max-md:text-[15px] ${tab === key ? 'bg-ink text-white shadow-xs max-md:bg-primary-transparent max-md:text-primary max-md:shadow-none dark:bg-surface-2 dark:text-ink dark:ring-1 dark:ring-line' : 'bg-transparent text-ink-2 hover:bg-surface-2 hover:text-ink'} ${rail ? 'justify-center px-0' : ''}`} aria-current={tab === key ? 'page' : undefined} onClick={() => go(key)}><AppIcon name={icon} size={18}/>{!rail && <span className="truncate">{label}</span>}{key === 'chat' && unread > 0 && <span aria-hidden="true" title={`${unread} tin chưa đọc`} className={rail ? 'absolute top-1 right-1 size-2 rounded-full bg-danger' : 'ml-auto grid h-5 min-w-5 place-items-center rounded-full bg-danger px-1.5 text-[11px] font-semibold text-white tabular-nums'}>{rail ? '' : unread > 99 ? '99+' : unread}</span>}{key === 'reports' && role.count > 0 && <span className={rail ? 'absolute top-1 right-1 size-2 rounded-full bg-danger' : 'ml-auto grid h-5 min-w-5 place-items-center rounded-full bg-danger px-1.5 text-[11px] font-semibold text-white tabular-nums'} aria-label={`${role.count} báo cáo chưa gửi`}>{!rail && role.count}</span>}</button>
  // Tìm nhanh and Tạo mới list what the menu itself shows (same checks), so nothing opens that the menu would not.
  const screens: Screen[] = ([
    ['feed', 'feed', 'Bảng tin'], ['chat', 'send', 'Tin nhắn'], ['taskboard', 'kanban', 'Quản lý Task'], ['calendar', 'calendar', 'Lịch'], ['reports', 'progress', 'Báo cáo'], ['notes', 'note', 'Ghi chú'], ['requests', 'requests', 'Yêu cầu'],
    ['people', 'people', 'Nhân sự'], ['leave', 'leave', 'Nghỉ & Công'], ['clock', 'check', 'Chấm công'], ...(clockViewer ? [['clockreview', 'shield', 'Quản lý chấm công']] : []),
    ...(session.capabilities?.includes('recruitment_domain.view_scoped_recruitment') ? [['recruitment', 'recruitment', 'Tuyển dụng']] : []),
    ['mypay', 'receipt', 'Lương của tôi'], ...(payrollManager ? [['payroll', 'coins', 'Bảng lương']] : []), ['documents', 'documents', 'Tài liệu'], ...(rewards ? [['rewards', 'rewards', 'Sao và đổi thưởng']] : []), ['feedback', 'comment', 'Góp ý & Báo lỗi'],
    ...(session.capabilities?.includes('people_domain.view_people_admin_panel') ? [['admin', 'admin', 'Quản trị hệ thống']] : []),
  ] as [typeof tab, Screen['icon'], string][]).map(([key, icon, label]) => ({ key, icon, label, note: 'Màn ERP', open: () => go(key) }))
  const creates = screens.filter(s => ['taskboard', 'calendar', 'requests', 'leave', 'notes', 'documents', 'rewards'].includes(s.key))
    .map(s => ({ ...s, label: ({ taskboard: 'Task', calendar: 'Sự kiện', requests: 'Yêu cầu', leave: 'Đơn xin nghỉ', notes: 'Ghi chú', documents: 'Tài liệu', rewards: 'Tặng sao' } as Record<string, string>)[s.key] }))
  const navTitle = (label: string) => rail ? <hr className="dx-nav-title mx-2 my-3 border-0 border-t border-line"/> : <p className="dx-nav-title mt-5 mb-1.5 px-[10px] text-[11px] font-semibold tracking-[0.06em] text-ink-3 uppercase first:mt-0 max-md:mt-4 max-md:px-3">{label}</p>

  if (isCRM) return <>{winter}<CRMApp session={session} theme={theme} onThemeChange={onThemeChange} effect={effect} onEffectChange={changeEffect} onLogout={onLogout} /></>

  return <div className={`dx-app app-shell--${tab} ${session.view_as ? 'app-shell--view-as' : ''} ${rail ? 'dx-rail' : ''} ${barHidden ? 'dx-bar-hidden' : ''}`} aria-busy={switchingPersona}>
    {winter}
    <ViewAsBanner session={session}/>
    <aside id="erp-sidebar" aria-label="Menu"
      className={`dx-sidebar fixed z-[70] flex flex-col border border-line bg-surface shadow-card transition-[width,transform] duration-200 max-md:inset-x-0 max-md:bottom-0 max-md:max-h-[85dvh] max-md:rounded-t-2xl max-md:pb-[env(safe-area-inset-bottom)] md:inset-y-3 md:left-3 md:rounded-card ${rail ? 'md:w-[56px]' : 'md:w-[242px]'} ${navOpen ? '' : 'max-md:invisible max-md:translate-y-full'}`} inert={switchingPersona}>
      <button type="button" aria-label={narrow ? 'Mở rộng menu' : 'Thu gọn menu'} title={narrow ? 'Mở rộng menu' : 'Thu gọn menu'} aria-expanded={!narrow} aria-controls="erp-sidebar" onClick={toggleRail} className="absolute top-1/2 -right-3 z-10 hidden h-12 w-6 -translate-y-1/2 cursor-pointer place-items-center rounded-full! border-2 border-surface bg-ink p-0 text-surface shadow-card hover:bg-primary md:grid"><AppIcon name={narrow ? 'chevronRight' : 'chevronLeft'} size={16}/></button>
      <div aria-hidden="true" className="grid h-5 shrink-0 touch-none place-items-center md:hidden" onTouchStart={(event) => { sheetDrag.current = event.touches[0].clientY }} onTouchEnd={(event) => { if (event.changedTouches[0].clientY - sheetDrag.current > 50) setNavOpen(false) }}><span className="h-1 w-9 rounded-full bg-line-2"/></div>
      <div className={`dx-logo flex h-14 shrink-0 items-center border-b border-border-color ${rail ? 'justify-center px-1' : 'px-3'}`}>
        <ProductSwitcher assets={!!session.product_entitlements?.includes('assetcontrol')} kanban={!!session.product_entitlements?.includes('kanban')} links={session.product_links} onHome={() => go('feed')}/>
        <button type="button" aria-label="Đóng menu" onClick={() => setNavOpen(false)} className="ml-2 grid size-11 shrink-0 place-items-center rounded-full border-0 bg-surface-2 text-ink md:hidden"><AppIcon name="close" size={18}/></button>
      </div>
      {!rail && <ProductBar current="erp" assets={!!session.product_entitlements?.includes('assetcontrol')} kanban={!!session.product_entitlements?.includes('kanban')} links={session.product_links} onHome={() => go('feed')}/>}
      <nav aria-label="Chức năng MRERP" className={`dx-nav flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain max-md:order-3 max-md:gap-0.5 max-md:px-3 max-md:pt-1 max-md:pb-4 ${rail ? 'p-2' : 'p-4'}`}>
        {navTitle('Làm việc')}
        {navButton('feed', 'feed', 'Bảng tin')}
        {navButton('chat', 'send', 'Tin nhắn')}
        {navButton('taskboard', 'kanban', 'Quản lý Task')}
        {navButton('calendar', 'calendar', 'Lịch')}
        {navButton('reports', 'progress', 'Báo cáo')}
        {navButton('notes', 'note', 'Ghi chú')}
        {navButton('requests', 'requests', 'Yêu cầu')}
        {/* Local 05/12/2026 (user: "làm hết, làm trên local trước"): features brought over from work.mrecom.vn. */}
        {navTitle('Nhân sự')}
        {navButton('people', 'people', 'Nhân sự')}
        {navButton('leave', 'leave', 'Nghỉ & Công')}
        {navButton('clock', 'check', 'Chấm công')}
        {clockViewer && navButton('clockreview', 'shield', 'Quản lý chấm công')}
        {session.capabilities?.includes('recruitment_domain.view_scoped_recruitment') && navButton('recruitment', 'recruitment', 'Tuyển dụng')}
        {navTitle('Tài chính')}
        {navButton('mypay', 'receipt', 'Lương của tôi')}
        {payrollManager && navButton('payroll', 'coins', 'Bảng lương')}
        {navTitle('Công ty')}
        {navButton('documents', 'documents', 'Tài liệu')}
        {rewards && navButton('rewards', 'rewards', 'Sao và đổi thưởng')}
        {navButton('feedback', 'comment', 'Góp ý & Báo lỗi')}
        {/* ADR-0161: Quản trị hệ thống (overview, permission matrix, change log); the server checks every read and change. */}
        {session.capabilities?.includes('people_domain.view_people_admin_panel') && navButton('admin', 'admin', 'Quản trị hệ thống')}
      </nav>
      {/* ADR-0135: the account card sits at the foot of the menu; it opens upward. */}
      <div className="dx-user shrink-0 border-t border-border-color p-2 max-md:order-2 max-md:border-t-0 max-md:border-b"><UserMenu uuid={session.employee_uuid} name={session.display_name} code={session.employee_code} onOpenWall={session.employee_uuid ? () => openWall(session.employee_uuid!) : undefined} onOpenProfile={() => go('profile')} onOpenSettings={() => go('settings')} onLogout={onLogout} /></div>
    </aside>
    {navOpen && <button className="fixed inset-0 z-[65] border-0 bg-black/40 md:hidden" aria-label="Đóng menu (nền)" tabIndex={-1} onClick={() => setNavOpen(false)}/>}
    <header className={`dx-topbar sticky top-0 z-50 flex h-14 items-center gap-3 max-md:h-12 border-b border-line bg-surface/85 px-3 backdrop-blur-md backdrop-saturate-150 md:top-3 md:mt-3 md:mr-3 md:rounded-card md:border md:shadow-card ${narrow ? 'md:ml-[80px]' : 'md:ml-[266px]'}`} inert={switchingPersona}>
      {titled ? <h1 className="dx-title m-0 truncate text-base font-semibold text-title">{pageTitle}</h1> : <strong className="dx-title truncate text-base font-semibold text-title">{pageTitle}</strong>}
      <div className="dx-actions ml-auto flex items-center gap-2">
        <QuickFind screens={screens} onPerson={session.employee_uuid ? openWall : undefined}/>
        {session.mock_identity && (session.debug_personas?.length ?? 0) > 0 && <label className="debug-role-switcher debug-role-switcher--dark"><span><i className="live-dot" />Vai trò</span><Select aria-label="Xem theo vai trò debug" className="h-7 min-w-[170px] text-[11px] font-bold" value={session.username ?? ''} disabled={switchingPersona} onChange={(event) => switchPersona(event.target.value)}>{session.debug_personas?.map((persona) => <option key={persona.username} value={persona.username}>{persona.label}</option>)}</Select></label>}
        <ViewAsControl session={session}/>
        <Toaster />
        <GlobalNotifications key={session.employee_uuid} refreshKey={tab} onGifts={setGiftSignal} onNavigate={(target,uuid) => {if(target==='wall'){if(uuid)openWall(uuid);else openTab('feed');return}if(target==='checkin'){openTab('reports');setReportTarget({place:'checkin',revision:Date.now()});return}openTab(target==='clock'&&clockReviewer?'clockreview':target);if(target==='leave'&&uuid)setLeaveTarget({uuid,revision:Date.now()});if(target==='requests'&&uuid)setRequestTarget({uuid,revision:Date.now()});if(target==='documents'&&uuid)setDocTarget({uuid,revision:Date.now()});if(target==='reports'&&uuid)setReportTarget({uuid,revision:Date.now()});if(target==='feedback'&&uuid)setFeedbackTarget({uuid,revision:Date.now()})}} />
        <SettingsMenu theme={theme} onThemeChange={onThemeChange} effect={effect} onEffectChange={changeEffect} />
        <QuickCreate items={creates}/>
      </div>
    </header>
    {/* User 24/12/2026: on a phone the daily screens are one tap away at the thumb; "Thêm" opens the rest as a sheet. The bar folds down to a small handle. */}
    {barHidden
      ? <button type="button" aria-label="Mở thanh dưới" aria-expanded={false} onClick={() => hideBar(false)} inert={switchingPersona || navOpen} className="dx-tabpull fixed bottom-[calc(6px+env(safe-area-inset-bottom))] left-1/2 z-[19] grid h-7 w-14 -translate-x-1/2 place-items-center rounded-full! border border-line bg-surface p-0 text-ink-2 shadow-card before:absolute before:-inset-2 md:hidden"><AppIcon name="chevronUp" size={16}/>{unread + role.count > 0 && <span className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full border-2 border-surface bg-danger"/>}</button>
      : <nav aria-label="Mở nhanh" className="dx-tabbar fixed inset-x-0 bottom-0 z-[19] grid grid-cols-5 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden" inert={switchingPersona || navOpen} aria-hidden={navOpen || undefined}>
        <button type="button" aria-label="Thu gọn thanh dưới" aria-expanded onClick={() => hideBar(true)} className="absolute -top-5 left-1/2 z-10 grid h-6 w-12 -translate-x-1/2 place-items-center rounded-full! border border-line bg-surface p-0 text-ink-3 shadow-xs before:absolute before:-inset-x-2 before:-top-2 before:bottom-0"><AppIcon name="chevronDown" size={14}/></button>
        {([['feed', 'feed', 'Bảng tin'], ['chat', 'send', 'Tin nhắn'], ['clock', 'check', 'Chấm công'], ['taskboard', 'kanban', 'Task']] as const).map(([key, icon, label]) =>
          <button key={key} type="button" aria-current={tab === key ? 'page' : undefined} onClick={() => go(key)} className={`relative flex h-[60px] flex-col items-center justify-center gap-1 border-0 bg-transparent p-0 text-[11px] font-medium ${tab === key ? 'text-primary' : 'text-ink-3'}`}><AppIcon name={icon} size={22}/>{label}{key === 'chat' && unread > 0 && <span aria-hidden="true" title={`${unread} tin chưa đọc`} className="absolute top-1.5 left-[calc(50%+6px)] grid h-[18px] min-w-[18px] place-items-center rounded-full border-2 border-surface bg-danger px-1 text-[10px] font-semibold text-white tabular-nums">{unread > 99 ? '99+' : unread}</span>}</button>)}
        <button type="button" aria-label="Mở menu" aria-expanded={navOpen} aria-controls="erp-sidebar" onClick={() => setNavOpen(true)} className={`relative flex h-[60px] flex-col items-center justify-center gap-1 border-0 bg-transparent p-0 text-[11px] font-medium ${['feed', 'chat', 'clock', 'taskboard'].includes(tab) ? 'text-ink-3' : 'text-primary'}`}><AppIcon name="menu" size={22}/>Thêm{role.count > 0 && <span className="absolute top-2 left-[calc(50%+8px)] size-2 rounded-full bg-danger"/>}</button>
      </nav>}
    {rewards && session.employee_uuid && !session.view_as && <Suspense fallback={null}><MyGiftStream/><MyGiftInbox signal={giftSignal} me={{ name: session.display_name ?? '', code: session.employee_uuid }} onSeeAll={() => openWall(session.employee_uuid!, '', true)}/></Suspense>}
    <main className={`workspace dx-main dx-main--bar ${narrow ? 'dx-main--rail' : ''}`} inert={switchingPersona}>
      {personaError && <div className="alert alert--error persona-error">{personaError}</div>}
      {tab !== 'settings' && tab !== 'chat' && <PushPrompt push={push}/>}
      {tab === 'wall' && wall ? <WallWorkspace key={`${wall.who}:${wall.at}`} session={session} onGiveStars={rewards ? () => giveStars(wall.who) : undefined} who={wall.who} greet={wall.greet} start={wall.stars ? 'stars' : ''} onOpenWall={openWall} onBack={() => { openTab(wall.from === 'wall' ? 'feed' : wall.from); if (wall.from === 'chat' && wall.chat) { setChatWith(null); setChatBack(wall.chat) } }} onMessage={(code) => { setChatWith({ code, at: Date.now() }); openTab('chat') }} onEditProfile={() => openTab('profile')} /> : tab === 'chat' ? <Suspense fallback={null}><ChatWorkspace session={session} openWith={chatWith} back={chatBack} onOpenWall={(who, from) => openWall(who, '', false, from)} /></Suspense> : tab === 'feed' ? <FeedWorkspace session={session} onOpenWall={openWall} onGiveStars={rewards ? giveStars : undefined} /> : tab === 'progress' ? <ProjectProgress /> : tab === 'calendar' ? <CalendarWorkspace session={session} onReport={(goal) => { openTab('reports'); setReportTarget({ ...goal, revision: Date.now() }) }} /> : tab === 'taskboard' ? <TaskBoardWorkspace session={session} /> : tab === 'reports' ? <Suspense fallback={null}><ReportDesk session={session} role={role} target={reportTarget} onSent={countDue} onBoard={() => openTab('taskboard')}/></Suspense> : tab === 'notes' ? <Suspense fallback={null}><NotesWorkspace session={session} /></Suspense> : tab === 'feedback' ? <Suspense fallback={null}><FeedbackWorkspace session={session} target={feedbackTarget} onTargetUsed={() => setFeedbackTarget(null)} /></Suspense> : tab === 'clock' ? <Suspense fallback={null}><ClockMine onLeave={kind => { openTab('leave'); setLeaveNew({ at: Date.now(), kind }) }} /></Suspense> : tab === 'mypay' ? <Suspense fallback={null}><MyPayslip /></Suspense> : tab === 'clockreview' ? <Suspense fallback={null}><ClockReview canReview={clockReviewer} /></Suspense> : tab === 'payroll' ? <Suspense fallback={null}><PayrollWorkspace /></Suspense> : tab === 'leave' ? <LeaveWorkspace session={session} target={leaveTarget} newAt={leaveNew.at} newKind={leaveNew.kind} /> : tab === 'profile' ? <ProfileWorkspace session={session} onStartScreen={(start_screen) => onSwitchSession({ ...session, start_screen })} onProfileUpdated={(employee) => onSwitchSession({ ...session, display_name: employee.display_name, profile_confirmed: session.profile_confirmed || !!employee.profile_confirmed_at })} /> : tab === 'settings' ? <SettingsWorkspace push={push} /> : tab === 'recruitment' ? <RecruitmentWorkspace session={session} /> : tab === 'documents' ? <Suspense fallback={null}><DocsWorkspace session={session} target={docTarget} /></Suspense> : tab === 'rewards' ? <RewardsWorkspace key={`${reviewTarget}:${giveTo?.at ?? 0}`} session={session} reviewTarget={reviewTarget} giveTo={giveTo} /> : tab === 'requests' ? <RequestsWorkspace session={session} target={requestTarget} /> : tab === 'admin' ? <AdminWorkspace session={session} /> : <PeopleWorkspace session={session} onOpenWall={openWall} />}
    </main>
  </div>
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [sso] = useState(() => readSsoRequest())
  // User 16/12/2026: the look (Basic / Invenza / Nexora, colour, light / dark / system) lives in theme/appearance.ts.
  const { theme } = useAppearance()
  const [loading, setLoading] = useState(true)
  const [sessionError, setSessionError] = useState('')
  const recheck = useCallback(async () => setSession(await api.session()), [])
  useEffect(() => { api.session().then(setSession).catch((error) => setSessionError(error instanceof Error ? error.message : 'Không thể kiểm tra phiên đăng nhập.')).finally(() => setLoading(false)) }, [])
  useEffect(() => {
    let checking = false
    let disposed = false
    const verify = async () => {
      if (checking) return
      checking = true
      try {
        const current = await api.session()
        if (!disposed) setSession(current)
      } catch {
        // An unavailable identity service must not sign the user out or grant access.
      } finally { checking = false }
    }
    window.addEventListener('mrerp:verify-session', verify)
    return () => { disposed = true; window.removeEventListener('mrerp:verify-session', verify) }
  }, [])
  if (loading) return <div className="boot-screen"><img className="boot-brand-logo" src="/brand/mr-ecom-logo.png" alt="MR ECOM" /><p>Đang khởi tạo workspace…</p></div>
  if (sessionError) return <main className="boot-screen"><h1>Chưa kiểm tra được phiên đăng nhập</h1><p role="alert">{sessionError}</p><button className="primary-button" onClick={() => window.location.reload()}>Thử lại</button><button className="secondary-button" onClick={() => { void api.logout().then(() => window.location.reload()) }}>Đăng xuất</button></main>
  if (!session?.authenticated) return <Login onLogin={setSession} session={session} />
  if (session.auth_method === 'native' && session.must_change_password) return <RequiredPasswordChange onDone={async () => setSession(await api.session())} onLogout={async () => { await api.logout(); setSession(await api.session()) }} />
  // 26/12/2026: once per person, nothing opens before HCNS approved the profile (the server refuses the rest too).
  if (session.profile_ready === false && !session.view_as) return <RequiredProfile onCheck={recheck} onLogout={async () => { await api.logout(); setSession(await api.session()) }} />
  if (sso) return <SsoGate request={sso} />
  return <Workspace key={session.username} session={session} theme={theme} onThemeChange={setMode} onSwitchSession={setSession} onLogout={async () => { await forgetPhone(); await api.logout(); setSession({ authenticated: false, auth_method: session.auth_method, csrf_cookie_name: session.csrf_cookie_name }) }} />
}
