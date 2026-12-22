import {createRoot} from 'react-dom/client'
import {CRMApp} from '../../src/crm/CRMApp'
import '../../src/index.css'
import '../../src/App.css'
import '../../src/hr-demo.css'
import '../../src/theme/clean.css'
import '../../src/theme/shell.css'
import '../../src/theme/winter.css'
// Same theme stack as main.tsx (Dreams + Tailwind local branch), so the CRM shell lays out as in the app.
import '../../src/theme/tailwind.css'
import '../../src/theme/dreams-shell.css'
import '../../src/theme/dreams-skin.css'
history.replaceState(null,'','/crm/orders'+location.search)
createRoot(document.getElementById('root')!).render(<CRMApp session={{authenticated:true,display_name:'Nhân sự QA'}} theme="light" onThemeChange={()=>{}} onLogout={()=>{}}/>)
