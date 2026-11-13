import {createRoot} from 'react-dom/client'
import {CRMApp} from '../../src/crm/CRMApp'
import '../../src/index.css'
import '../../src/App.css'
history.replaceState(null,'','/crm/orders'+location.search)
createRoot(document.getElementById('root')!).render(<CRMApp session={{authenticated:true,display_name:'Nhân sự QA'}} theme="light" onThemeChange={()=>{}} onLogout={()=>{}}/>)
