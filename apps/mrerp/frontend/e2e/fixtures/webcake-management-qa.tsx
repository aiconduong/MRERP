import {createRoot} from 'react-dom/client'
import {WebcakeWorkspace} from '../../src/crm/WebcakeWorkspace'
import '../../src/index.css'
import '../../src/theme/tailwind.css'
import '../../src/App.css'
import '../../src/crm/crm.css'
import '../../src/crm/crm-app.css'
import '../../src/crm/crm-live.css'
// CRMApp passes the CRM context; the default Team is the EDU code for CEO.
const context={role:'ceo',employee_uuid:'qa',team_uuid:'edu',teams:[{uuid:'edu',code:'EDU',name:'EDU'}],employees:[]}
createRoot(document.getElementById('root')!).render(<div className="crm-app crm-live"><main style={{padding:24,minWidth:0}}><WebcakeWorkspace context={context}/></main></div>)
