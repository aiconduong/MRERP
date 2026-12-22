import {createRoot} from 'react-dom/client'
import {useState} from 'react'
import {ReportPeriod} from '../../src/crm/ReportQuickControls'
import {WebcakeReviewGroups} from '../../src/crm/WebcakeReviewGroups'
import '../../src/index.css'
import '../../src/theme/tailwind.css'
import '../../src/crm/crm-app.css'
import '../../src/crm/crm-live.css'
import '../../src/crm/report-compact.css'
function Fixture(){const [month,setMonth]=useState('2026-11');return <main className="crm-app" style={{maxWidth:1120,margin:'24px auto',padding:16}}><h1>Quản lý đơn hàng</h1><div className="report-quick-controls"><ReportPeriod month={month} min="2026-09" max="2026-11" onChange={setMonth}/></div><WebcakeReviewGroups scopeQuery="team=qa" refresh={0} onChanged={()=>{}}/></main>}
createRoot(document.getElementById('root')!).render(<Fixture/>);
