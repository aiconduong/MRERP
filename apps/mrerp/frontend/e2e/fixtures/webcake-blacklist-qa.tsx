import {createRoot} from 'react-dom/client'
import {PhoneBlacklist,WebcakeReview} from '../../src/crm/WebcakeControls'
import {OrderOverlay} from '../../src/crm/OrderOverlay'
import '../../src/index.css'
import '../../src/theme/tailwind.css'
import '../../src/App.css'
import '../../src/crm/crm-live.css'
import '../../src/crm/crm-app.css'
import '../../src/crm/orders-workspace.css'
// Synthetic, isolated visual fixture. Never forwards a request to the local CRM.
window.fetch=async(url)=>String(url).includes('/webcake/review')?new Response(JSON.stringify({count:1,pending_count:1,results:[{uuid:'qa-receipt',display_id:'QA-1',version:1,state:'pending',reason:'suspected_duplicate',name:'Khach QA',phone:'0900000001',product:'San pham QA',date:'2026-11-04',total_price:10000,shipping_fee:0,history:[]}]}),{headers:{'Content-Type':'application/json'}}):new Response(JSON.stringify({version:1,count:2,results:[{phone:'0900000001',blocked:true,reason:'Số thử QA'},{phone:'0900000002',blocked:false,reason:'Đã kiểm tra lại'}]}),{status:200,headers:{'Content-Type':'application/json'}})
createRoot(document.getElementById('root')!).render(<main className="crm-app"><h1>QA · Dữ liệu giả</h1>{location.search.includes('review')?<WebcakeReview refresh={0} onChanged={()=>{}} onCount={()=>{}}/>:<OrderOverlay title="Blacklist" onClose={()=>{}}><PhoneBlacklist/></OrderOverlay>}</main>)
