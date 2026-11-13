import {createRoot} from 'react-dom/client'
import {CpqcTrace} from '../../src/crm/CpqcTrace'
import '../../src/index.css'
import '../../src/App.css'
import '../../src/crm/crm-app.css'
// Synthetic IDs only. Playwright intercepts all API calls before opening this fixture.
createRoot(document.getElementById('root')!).render(<CpqcTrace cell={{team:'qa-team',employee:'qa-employee',date:'2026-11-09',label:'QA · 09/11'}} onClose={()=>{document.getElementById('root')!.textContent='Đã đóng'}} />)
