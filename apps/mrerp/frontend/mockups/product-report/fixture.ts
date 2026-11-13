import type {CRMContext, ProductCosts, Report, ReportMetrics} from '../../src/crm/crm-api'

// Synthetic aggregates only. Nothing is copied from business records or written to an API.
export const products = ['SALADS AND COLD DISHES', 'JUICE – GREEN JUICE FOR GOLDEN HEALTH', '50 COOKING RECIPES', 'COFFEE SHOP AT HOME', 'UKULELE FOR BEGINNERS', 'CLASSIC CARINDERIA RECIPES']
export const people = ['LINHTX', 'DIEPEDU', 'TRUNGHM']
export const context: CRMContext = {employee_uuid:'demo-leader', display_name:'Tài khoản minh họa', role:'leader', team_uuid:'edu', teams:[{uuid:'edu',name:'EDU',code:'EDU'},{uuid:'trend',name:'Trend',code:'TREND'}],employees:people.map((name,i)=>({uuid:`demo-${i}`,code:name,name,team_uuid:'edu'}))}
export type Row = {product:string; person:string; date:string; count:number; value:number; ad_cost:number|null}
function baseFixture(month:string, state:string):Row[] {
  if(state==='empty') return []
  const days=new Date(Number(month.slice(0,4)),Number(month.slice(5)),0).getDate()
  return products.flatMap((product,p)=>people.flatMap((person,i)=>Array.from({length:state==='full'?days:10},(_,d)=>{
    const count=5+(p*7+i*3+d*5)%24
    // Demo booked revenue includes shipping, PHP -> VND at the existing approved rate.
    const value=count*(p%2?1199:779)*398
    return {product,person,date:`${month}-${String(d+1).padStart(2,'0')}`,count,value,ad_cost:Math.round(value*(.19+((p+i+d)%15)/100))}
  })))
}
export function sum(rows:Row[]):ReportMetrics {
  return rows.length?{count:rows.reduce((n,r)=>n+r.count,0),value:String(rows.reduce((n,r)=>n+r.value,0)),ad_cost:rows.some(r=>r.ad_cost!==null)?String(rows.reduce((n,r)=>n+(r.ad_cost??0),0)):null}:{count:null,value:null,ad_cost:null}
}
export function reportFor(rows:Row[]):Report {
  const names=people.filter(p=>rows.some(r=>r.person===p))
  const dates=[...new Set(rows.map(r=>r.date))]
  return {source:'sheet',metrics:sum(rows),groups:{employee_uuid:names.map(name=>({key:`edu/demo-${people.indexOf(name)}`,name,employee_code:name,...sum(rows.filter(r=>r.person===name))})),employee_date:names.flatMap(name=>dates.map(date=>({key:`edu/demo-${people.indexOf(name)}`,date,...sum(rows.filter(r=>r.person===name&&r.date===date))}))),date:dates.map(date=>({key:date,...sum(rows.filter(r=>r.date===date))}))},definitions:'Mockup'}
}
export function advertisingFor(rows:Row[]):ProductCosts {
  return {complete:true,ad_cost:String(sum(rows).ad_cost??0),rows:products.filter(p=>rows.some(r=>r.product===p)).map(name=>({name,ad_cost:String(sum(rows.filter(r=>r.product===name)).ad_cost),days:[]})),days:[],details:rows.filter(r=>r.ad_cost!==null).map((r,i)=>({source_row:`demo-${i}`,date:r.date,product:r.product,employee_uuid:`demo-${people.indexOf(r.person)}`,employee_name:r.person,employee_code:r.person,currency:'USD',rate:'26250',ad_cost:String(r.ad_cost),note:null}))}
}

export const unknownProduct = 'Chưa xác định sản phẩm'
export type DemoOrder = {id:string; date:string; person:string; product:string; combo:string; amount:number; shipping:number}
export function orderFixture(month:string,state:string):DemoOrder[] {
  let id=103
  const generated=baseFixture(month,state).flatMap(r=>Array.from({length:r.count},()=>({
    id:String(id++),date:r.date,person:r.person,product:r.product,
    combo:products.indexOf(r.product)%2?'Combo 2 sách':'1 sách',
    amount:products.indexOf(r.product)%2?1199:699,shipping:products.indexOf(r.product)%2?0:80
  })))
  if(!generated.length)return []
  return [
    {id:'101',date:month+'-01',person:'LINHTX',product:'COFFEE SHOP AT HOME',combo:'Combo 2 sách',amount:1199,shipping:0},
    {id:'102',date:month+'-01',person:'DIEPEDU',product:unknownProduct,combo:'1 sách',amount:699,shipping:80},
    ...generated
  ]
}
export function fixture(month:string,state:string,orders:DemoOrder[]):Row[] {
  const grouped=new Map<string,Row>()
  const key=(product:string,person:string,date:string)=>JSON.stringify([product,person,date])
  for(const r of baseFixture(month,state)) grouped.set(key(r.product,r.person,r.date),{...r,count:0,value:0})
  for(const o of orders){
    const k=key(o.product,o.person,o.date)
    const row=grouped.get(k)??{product:o.product,person:o.person,date:o.date,count:0,value:0,ad_cost:null}
    row.count+=1;row.value+=(o.amount+o.shipping)*398;grouped.set(k,row)
  }
  return [...grouped.values()]
}
