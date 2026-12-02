import { RequiredPasswordChange } from './components/RequiredPasswordChange'
import { useEffect, useState } from 'react'
import './App.css'
import { api } from './api'
import { Login } from './components/Login'
import { ProjectProgress } from './components/ProjectProgress'
import { PeopleWorkspace } from './people/PeopleWorkspace'
import { LeaveWorkspace } from './leave/LeaveWorkspace'
import { ProfileWorkspace } from './profile/ProfileWorkspace'
import { AdminWorkspace } from './admin/AdminWorkspace'
import { DashboardWorkspace } from './dashboard/DashboardWorkspace'
import { FeedWorkspace } from './feed/FeedWorkspace'
import { TaskWorkspace } from './tasks/TaskWorkspace'
import { AppIcon } from './components/AppIcon'
import { GlobalNotifications } from './components/GlobalNotifications'
import { ViewAsBanner, ViewAsControl } from './components/ViewAsControl'
import { SettingsMenu, type Theme } from './components/SettingsMenu'
import { showProjectProgress } from './projectStatus'
import { SettingsWorkspace } from './settings/SettingsWorkspace'
import { RecruitmentWorkspace } from './recruitment/RecruitmentWorkspace'
import { DocumentsWorkspace } from './documents/DocumentsWorkspace'
import { RewardsWorkspace } from './rewards/RewardsWorkspace'
import { PerformanceWorkspace } from './performance/PerformanceWorkspace'
import { RequestsWorkspace } from './requests/RequestsWorkspace'
import './crm/crm.css'
import { CRMApp } from './crm/CRMApp'
import type { Session } from './types'

function Workspace({ session, theme, onThemeChange, onLogout, onSwitchSession }: { session: Session; theme: Theme; onThemeChange: (theme: Theme) => void; onLogout: () => void; onSwitchSession: (session: Session) => void }) {
  const [tab, setTab] = useState<'dashboard' | 'feed' | 'tasks' | 'people' | 'leave' | 'progress' | 'profile' | 'admin' | 'settings' | 'recruitment' | 'documents' | 'rewards' | 'performance' | 'requests'>(() => { const view = new URLSearchParams(window.location.search).get('workspace'); return view === 'profile' || view === 'settings' ? view : 'dashboard' })
  const isCRM = /^\/crm(?:\/|$)/.test(window.location.pathname)
  const [switchingPersona, setSwitchingPersona] = useState(false)
  const [personaError, setPersonaError] = useState('')
  const [leaveTarget, setLeaveTarget] = useState<{uuid:string;revision:number}|null>(null)
  const [requestTarget, setRequestTarget] = useState<{uuid:string;revision:number}|null>(null)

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

  const pageTitle = tab === 'performance' ? 'Đánh giá nhân sự' : tab === 'dashboard' ? 'Tổng quan' : tab === 'feed' ? 'Bảng tin' : tab === 'tasks' ? 'Giao việc & Tiến độ' : tab === 'people' ? 'Nhân sự' : tab === 'leave' ? 'Nghỉ & Công' : tab === 'profile' ? 'Hồ sơ của tôi' : tab === 'admin' ? 'Quản trị' : tab === 'settings' ? 'Cài đặt cá nhân' : tab === 'recruitment' ? 'Tuyển dụng' : tab === 'documents' ? 'Tài liệu' : tab === 'rewards' ? 'Sao & Đổi thưởng' : tab === 'requests' ? 'Yêu cầu' : 'Tiến độ dự án'
  // These workspaces draw their own heading; the others get the page title as the bar's <h1>.
  const titled = !['people', 'performance', 'rewards', 'recruitment', 'documents', 'requests'].includes(tab)
  const [navOpen, setNavOpen] = useState(false)
  // User 02/12/2026: the sidebar can fold to an icon rail; a per-viewer convenience kept in this browser only.
  const [rail, setRail] = useState(() => { try { return window.localStorage.getItem('erp-sidebar-rail') === '1' } catch { return false } })
  const toggleRail = () => setRail(v => { try { window.localStorage.setItem('erp-sidebar-rail', v ? '0' : '1') } catch { /* this page only */ } return !v })
  const go = (next: typeof tab) => { setTab(next); setNavOpen(false) }
  const navButton = (key: typeof tab, icon: Parameters<typeof AppIcon>[0]['name'], label: string) =>
    <button key={key} className={`nav-link ${tab === key ? 'active' : ''}`} aria-current={tab === key ? 'page' : undefined} onClick={() => go(key)}><AppIcon name={icon}/>{label}</button>

  if (isCRM) return <CRMApp session={session} theme={theme} onThemeChange={onThemeChange} onLogout={onLogout} />

  return <div className={`app-shell app-shell--${isCRM ? 'crm' : tab} ${session.view_as ? 'app-shell--view-as' : ''} ${rail ? 'clean-rail' : ''}`} aria-busy={switchingPersona}>
    <ViewAsBanner session={session}/>
    {/* UI overhaul phase 1 (user approved 02/12/2026): a light top bar with the page title and account actions;
        products and navigation live in the left sidebar (mockup output/mockups/ui-stripe-linear.html). */}
    <header className="product-bar" inert={switchingPersona}>
      <button className="clean-menu" aria-label={navOpen ? 'Đóng menu' : 'Mở menu'} aria-expanded={navOpen} aria-controls="erp-sidebar" onClick={() => setNavOpen(v => !v)}><AppIcon name="menu" size={18}/></button>
      {titled ? <h1 className="clean-title">{pageTitle}</h1> : <strong className="clean-title">{pageTitle}</strong>}
      <div className="product-bar__actions">
        {session.mock_identity && (session.debug_personas?.length ?? 0) > 0 && <label className="debug-role-switcher debug-role-switcher--dark"><span><i className="live-dot" />Vai trò</span><select aria-label="Xem theo vai trò debug" value={session.username} disabled={switchingPersona} onChange={(event) => switchPersona(event.target.value)}>{session.debug_personas?.map((persona) => <option key={persona.username} value={persona.username}>{persona.label}</option>)}</select></label>}
        <ViewAsControl session={session}/>
        {!isCRM && <GlobalNotifications key={session.employee_uuid} refreshKey={tab} onNavigate={(target,uuid) => {setTab(target);if(target==='leave'&&uuid)setLeaveTarget({uuid,revision:Date.now()});if(target==='requests'&&uuid)setRequestTarget({uuid,revision:Date.now()})}} />}
        <SettingsMenu theme={theme} onThemeChange={onThemeChange} onOpenSettings={() => isCRM ? window.location.assign('/?workspace=settings') : setTab('settings')} onLogout={onLogout} />
        <button className="product-user" aria-label={`Mở hồ sơ của ${session.display_name}`} onClick={() => isCRM ? window.location.assign('/?workspace=profile') : setTab('profile')}>
          <span className="avatar">{(session.display_name ?? 'MR').slice(0, 2).toUpperCase()}</span>
          <span><strong>{session.display_name}</strong><small>{session.employee_code}</small></span>
        </button>
      </div>
    </header>
    {!isCRM && <aside id="erp-sidebar" className={`sidebar ${navOpen ? 'clean-open' : ''}`} inert={switchingPersona}>
      <button className="product-brand" aria-label="Về Tổng quan MRERP" onClick={() => go('dashboard')}>
        <img src="/brand/mr-ecom-logo.png" alt="" />
        <strong>MR ECOM</strong>
      </button>
      <nav className="product-switcher" aria-label="Hệ sinh thái MR ECOM">
        <a href="/" className="product-switcher__item active" aria-current="page"><span className="product-switcher__label">MRERP</span></a>
        <a className="product-switcher__item product-switcher__item--external" href="/crm" target="_blank" rel="noopener noreferrer" aria-label="MRECRM"><span className="product-switcher__label">CRM</span><AppIcon name="external" size={12}/></a>
        <a className="product-switcher__item product-switcher__item--external" href="https://trello.mrecomapp.click/mrekanban/" target="_blank" rel="noopener noreferrer" aria-label="Mở MREKANBAN trong tab mới"><span className="product-switcher__label">Kanban</span><AppIcon name="external" size={12}/></a>
        {session.product_entitlements?.includes('assetcontrol') && <a className="product-switcher__item product-switcher__item--external" href="https://www.mrecomapp.click/" target="_blank" rel="noopener noreferrer" aria-label="Mở ASSETCONTROL trong tab mới"><span className="product-switcher__label">Tài sản</span><AppIcon name="external" size={12}/></a>}
      </nav>
      <nav aria-label="Chức năng MRERP">
        <p className="nav-group">Làm việc</p>
        {navButton('dashboard', 'home', 'Tổng quan')}
        {navButton('feed', 'feed', 'Bảng tin')}
        {navButton('tasks', 'tasks', 'Giao việc & Tiến độ')}
        {navButton('requests', 'requests', 'Yêu cầu')}
        <p className="nav-group">Nhân sự</p>
        {navButton('people', 'people', 'Nhân sự')}
        {navButton('leave', 'leave', 'Nghỉ & Công')}
        {session.capabilities?.some(c=>c.startsWith('performance_domain.')) && navButton('performance', 'people', 'Đánh giá nhân sự')}
        {session.capabilities?.includes('recruitment_domain.view_scoped_recruitment') && navButton('recruitment', 'recruitment', 'Tuyển dụng')}
        {(session.capabilities?.includes('documents_domain.view_documents') || session.capabilities?.includes('rewards_domain.view_rewards') || showProjectProgress) && <p className="nav-group">Công ty</p>}
        {session.capabilities?.includes('documents_domain.view_documents') && navButton('documents', 'documents', 'Tài liệu')}
        {session.capabilities?.includes('rewards_domain.view_rewards') && navButton('rewards', 'rewards', 'Sao & Đổi thưởng')}
        {showProjectProgress && navButton('progress', 'progress', 'Tiến độ')}
        <p className="nav-group">Cá nhân</p>
        {navButton('profile', 'profile', 'Hồ sơ của tôi')}
        {session.capabilities?.includes('people_domain.view_people_admin_panel') && navButton('admin', 'admin', 'Quản trị')}
      </nav>
      <button type="button" className="clean-collapse" aria-pressed={rail} aria-label={rail ? 'Mở rộng menu' : 'Thu gọn menu'} title={rail ? 'Mở rộng menu' : 'Thu gọn menu'} onClick={toggleRail}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 6l-6 6 6 6M19 5v14"/></svg><span>Thu gọn menu</span></button>
      {session.auth_method !== 'native' && <div className="sidebar-foot"><div className="mock-badge">{session.auth_method === 'oidc' ? 'Tài khoản công ty · Pilot' : 'Mock Identity'}</div></div>}
    </aside>}
    {navOpen && <button className="clean-scrim" aria-label="Đóng menu" onClick={() => setNavOpen(false)}/>}
    <main className="workspace" inert={switchingPersona}>
      {personaError && <div className="alert alert--error persona-error">{personaError}</div>}
      {tab === 'performance' ? <PerformanceWorkspace session={session}/> : tab === 'dashboard' ? <DashboardWorkspace onNavigate={(target) => setTab(target)} /> : tab === 'feed' ? <FeedWorkspace session={session} /> : tab === 'tasks' ? <TaskWorkspace session={session} /> : tab === 'progress' ? <ProjectProgress /> : tab === 'leave' ? <LeaveWorkspace session={session} target={leaveTarget} /> : tab === 'profile' ? <ProfileWorkspace session={session} onProfileUpdated={(employee) => onSwitchSession({ ...session, display_name: employee.display_name })} /> : tab === 'settings' ? <SettingsWorkspace session={session} /> : tab === 'recruitment' ? <RecruitmentWorkspace session={session} /> : tab === 'documents' ? <DocumentsWorkspace session={session} /> : tab === 'rewards' ? <RewardsWorkspace session={session} /> : tab === 'requests' ? <RequestsWorkspace session={session} target={requestTarget} /> : tab === 'admin' ? <AdminWorkspace session={session} /> : <PeopleWorkspace session={session} />}
    </main>
  </div>
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [theme, setTheme] = useState<Theme>(() => window.localStorage.getItem('mrerp-theme') === 'dark' ? 'dark' : 'light')
  const [loading, setLoading] = useState(true)
  const [sessionError, setSessionError] = useState('')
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
  useEffect(() => { document.documentElement.dataset.theme = theme; document.documentElement.style.colorScheme = theme; window.localStorage.setItem('mrerp-theme', theme) }, [theme])
  if (loading) return <div className="boot-screen"><img className="boot-brand-logo" src="/brand/mr-ecom-logo.png" alt="MR ECOM" /><p>Đang khởi tạo workspace…</p></div>
  if (sessionError) return <main className="boot-screen"><h1>Chưa kiểm tra được phiên đăng nhập</h1><p role="alert">{sessionError}</p><button className="primary-button" onClick={() => window.location.reload()}>Thử lại</button><button className="secondary-button" onClick={() => { void api.logout().then(() => window.location.reload()) }}>Đăng xuất</button></main>
  if (!session?.authenticated) return <Login onLogin={setSession} session={session} />
  if (session.auth_method === 'native' && session.must_change_password) return <RequiredPasswordChange onDone={async () => setSession(await api.session())} onLogout={async () => { await api.logout(); setSession(await api.session()) }} />
  return <Workspace key={session.username} session={session} theme={theme} onThemeChange={setTheme} onSwitchSession={setSession} onLogout={async () => { await api.logout(); setSession({ authenticated: false, auth_method: session.auth_method, csrf_cookie_name: session.csrf_cookie_name }) }} />
}
