import {test,expect,type Page} from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
const root=path.resolve(process.cwd(),'.impeccable/review')
async function setup(page:Page,staff=false){
 let folders=[{uuid:'jd',name:'JD tuyển dụng',version:1,document_count:26},{uuid:'guides',name:'Hướng dẫn',version:1,document_count:0}]
 const writes:Array<{method:string;body:Record<string,unknown>}>=[]
 const docs=Array.from({length:26},(_,i)=>({uuid:`doc-${i}`,title:`JD — Chuyên viên ${i+1}`,external_url:`https://example.com/jd/${i}`,description:'',category:'JD',folder:'jd',folder_name:'JD tuyển dụng',owner_name:'HR Demo',scope:'company',scope_label:'Toàn công ty',audience_team_names:[],audience_employee_names:[],versions:[],can_manage:!staff,is_archived:false,updated_at:'2026-10-17T08:00:00Z'}))
 await page.route('**/api/**',async route=>{
  const req=route.request(),url=new URL(req.url())
  if(url.pathname==='/api/v1/auth/session/')return route.fulfill({json:{authenticated:true,username:'demo',display_name:'Demo',employee_code:'DEMO001',capabilities:['documents_domain.view_documents',...(!staff?['documents_domain.manage_all_documents','documents_domain.upload_documents']:[])]}})
  if(url.pathname==='/api/v1/documents/audience-options/')return route.fulfill({json:{teams:[{uuid:'team',name:'Team Demo'}],employees:[]}})
  if(url.pathname.startsWith('/api/v1/documents/folders/')){
   if(req.method()==='POST'){
    const body=req.postDataJSON();writes.push({method:'POST',body});const row={uuid:'new',name:body.name,version:1,document_count:0};folders.push(row);return route.fulfill({status:201,json:row})
   }
   if(req.method()==='PATCH'){
    const body=req.postDataJSON();writes.push({method:'PATCH',body});const row=folders.find(f=>url.pathname.includes(`/${f.uuid}/`))!;expect(body.expected_version).toBe(row.version)
    if(body.name==='Trùng tên')return route.fulfill({status:400,json:{detail:'Tên thư mục đã tồn tại.'}})
    row.name=body.name;row.version++;return route.fulfill({json:row})
   }
   return route.fulfill({json:{count:folders.length,results:folders,next:null}})
  }
  if(url.pathname==='/api/v1/documents/documents/'){
   if(url.searchParams.get('folder_uuid')!=='jd')return route.fulfill({json:{count:0,results:[],next:null}})
   const second=url.searchParams.get('page')==='2'
   return route.fulfill({json:{count:26,results:second?docs.slice(20):docs.slice(0,20),next:second?null:'/api/v1/documents/documents/?folder_uuid=jd&page=2'}})
  }
  return route.fulfill({status:403,json:{detail:'No fixture'}})
 })
 await page.goto('/');await page.getByRole('button',{name:'Tài liệu',exact:true}).click();await expect(page.getByRole('button',{name:'JD tuyển dụng 26 tài liệu',exact:true})).toBeVisible()
 return writes
}

test('Thư mục: HR tạo, đổi tên, giữ lỗi và mở đủ tài liệu phân trang',async({page})=>{
 const writes=await setup(page);fs.mkdirSync(root,{recursive:true})
 await page.setViewportSize({width:1440,height:980});await page.screenshot({path:path.join(root,'document-folders-desktop.png'),fullPage:true})
 await page.setViewportSize({width:390,height:844});await page.screenshot({path:path.join(root,'document-folders-mobile.png'),fullPage:true});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy()
 await page.getByRole('button',{name:'Đổi tên JD tuyển dụng'}).click();await page.getByLabel('Tên thư mục').fill('Trùng tên');await page.getByRole('button',{name:'Lưu',exact:true}).click();await expect(page.getByRole('alert')).toContainText('đã tồn tại');await expect(page.getByLabel('Tên thư mục')).toHaveValue('Trùng tên')
 await page.getByLabel('Tên thư mục').fill('JD tuyển dụng mới');await page.getByRole('button',{name:'Lưu',exact:true}).click();await expect(page.getByRole('button',{name:'JD tuyển dụng mới 26 tài liệu',exact:true})).toBeVisible()
 await page.getByRole('button',{name:'Tạo thư mục',exact:true}).click();await page.getByLabel('Tên thư mục').fill('Quy trình');await page.getByRole('button',{name:'Lưu',exact:true}).click();await expect(page.getByRole('button',{name:'Quy trình 0 tài liệu',exact:true})).toBeVisible();expect(writes).toHaveLength(3)
 await page.getByRole('button',{name:'JD tuyển dụng mới 26 tài liệu',exact:true}).click();await expect(page.locator('.document-row')).toHaveCount(26);await expect(page.locator('.document-row').first()).toHaveAttribute('rel','noopener noreferrer')
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();await page.screenshot({path:path.join(root,'document-folder-content-mobile.png'),fullPage:false})
 await page.setViewportSize({width:1440,height:980});await page.screenshot({path:path.join(root,'document-folder-content-desktop.png'),fullPage:false})
 await page.getByRole('button',{name:'Tạo tài liệu',exact:true}).click();await expect(page.locator('.document-composer')).toBeVisible();await expect(page.getByLabel('Liên kết',{exact:true})).toBeVisible();await expect(page.locator('.document-composer input[type=file]')).toHaveCount(0);await expect(page.getByRole('button',{name:'Phát hành',exact:true})).toBeDisabled();await page.getByRole('button',{name:'Tài liệu /',exact:true}).click();await expect(page.locator('.document-folder-list')).toBeVisible();await expect(page.locator('.document-composer')).toHaveCount(0)
})

test('Thư mục: Staff chỉ xem, không có nút quản lý',async({page})=>{
 const writes=await setup(page,true);await expect(page.getByRole('button',{name:'Tạo thư mục',exact:true})).toHaveCount(0);await expect(page.getByRole('button',{name:/Đổi tên/})).toHaveCount(0)
 await page.getByRole('button',{name:'JD tuyển dụng 26 tài liệu',exact:true}).click();await expect(page.locator('.document-row')).toHaveCount(26);await expect(page.getByRole('button',{name:'Tạo tài liệu',exact:true})).toHaveCount(0);expect(writes).toHaveLength(0)
})
