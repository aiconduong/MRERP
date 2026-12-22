import {createRoot} from 'react-dom/client'
import {WebcakeReviewGroups} from '../../src/crm/WebcakeReviewGroups'
import '../../src/index.css'
import '../../src/theme/tailwind.css'
import '../../src/crm/crm-live.css'
createRoot(document.getElementById('root')!).render(<main style={{maxWidth:1120,margin:'24px auto',padding:16}}><h1>Quản lý đơn hàng</h1><WebcakeReviewGroups scopeQuery="team=qa" refresh={0} onChanged={()=>{}}/></main>)
