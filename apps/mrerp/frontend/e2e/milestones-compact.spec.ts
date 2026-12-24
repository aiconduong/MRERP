import {test,expect} from '@playwright/test';
for(const width of [1440,390]) test(`KPI registration and Leader return ${width}`,async({page},info)=>{
 await page.setViewportSize({width,height:900});
 let rows:any[]=[];let body:any;
 await page.route('**/api/**',async route=>{
  if(route.request().method()==='POST'){body=route.request().postDataJSON();rows=[{uuid:'r',employee_uuid:'staff',employee_name:'Nhân sự mẫu',team_name:'Alpha',target:String(body.target),status:'pending',version:1,can_decide:true,actual:null,bonus:null,rate:null,provisional:true,note:'',reason:''}];}
  if(route.request().method()==='PATCH'){body=route.request().postDataJSON();rows=[{...rows[0],status:'returned',reason:body.reason,can_decide:false}];}
  // The milestones API returns the overview plus can_register for the viewer.
  await route.fulfill({json:{overview:rows,can_register:!page.url().includes('leader'),results:rows}});
 });
 await page.route('**/milestone-harness*',route=>route.fulfill({contentType:'text/html',body:`<html lang="vi"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module">import RefreshRuntime from '/@react-refresh';RefreshRuntime.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true;const {default:React}=await import('/node_modules/.vite/deps/react.js');const {default:ReactDOM}=await import('/node_modules/.vite/deps/react-dom_client.js');await import('/src/index.css');await import('/src/App.css');const {MonthlyMilestones}=await import('/src/performance/MonthlyMilestones.tsx');ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(MonthlyMilestones,{month:'2026-11',session:{employee_uuid:location.search?'leader':'staff',capabilities:location.search?['performance_domain.view_own_reviews','performance_domain.manage_team_reviews']:['performance_domain.view_own_reviews']}}));</script></html>`}));
 await page.goto('/milestone-harness');
 await page.getByRole('button',{name:'Gửi duyệt',exact:true}).click({force:true});
 expect(body).toBeUndefined();
 await page.getByRole('combobox',{name:'Mốc KPI của tôi',exact:true}).click();
 await page.getByRole('option',{name:'130 triệu',exact:true}).click();
 await page.getByRole('button',{name:'Gửi duyệt',exact:true}).click();
 await expect(page.getByText(/Mốc của tôi:.*Chờ duyệt/)).toBeVisible();
 expect(body.target).toBe(130000000);
 await page.goto('/milestone-harness?leader');
 await page.getByRole('button',{name:'Xem Nhân sự mẫu',exact:true}).click();
 await expect(page.getByRole('button',{name:'Duyệt mốc',exact:true})).toBeVisible();
 await page.screenshot({path:info.outputPath('leader.png'),fullPage:true});
 await page.getByRole('button',{name:'Yêu cầu chọn lại',exact:true}).click();
 await page.getByRole('textbox',{name:'Lý do',exact:true}).fill('Chọn mốc phù hợp');
 await page.getByRole('button',{name:'Gửi yêu cầu',exact:true}).click();
 expect(body.action).toBe('return');
 await expect(page.getByText('Cần chọn lại',{exact:true})).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
