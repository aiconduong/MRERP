import {createRoot} from 'react-dom/client'
import {WebcakeWorkspace} from '../../src/crm/WebcakeWorkspace'
import '../../src/index.css'
import '../../src/App.css'
import '../../src/crm/crm.css'
import '../../src/crm/crm-app.css'
import '../../src/crm/crm-live.css'
createRoot(document.getElementById('root')!).render(<div className="crm-app crm-live"><main style={{padding:24,minWidth:0}}><WebcakeWorkspace/></main></div>)
