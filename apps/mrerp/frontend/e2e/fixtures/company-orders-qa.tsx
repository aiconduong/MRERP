import {createRoot} from 'react-dom/client'
import {useState} from 'react'
import {CRMImport} from '../../src/crm/CRMImport'
import {CompanyOrderReview} from '../../src/crm/CompanyOrders'
import '../../src/index.css'
import '../../src/theme/tailwind.css'
import '../../src/App.css'
import '../../src/crm/crm-app.css'
import '../../src/crm/crm-live.css'
function Harness(){const[review,setReview]=useState(false);return <main className="crm-app crm-live" style={{padding:20,maxWidth:1200,margin:'auto'}}><button onClick={()=>setReview(!review)}>Hàng chờ QA</button>{review?<CompanyOrderReview onChanged={()=>{}} onClose={()=>setReview(false)}/>:<CRMImport kind="orders" onCommitted={()=>{}} onClose={()=>{}}/>}</main>}
createRoot(document.getElementById('root')!).render(<Harness/> )
