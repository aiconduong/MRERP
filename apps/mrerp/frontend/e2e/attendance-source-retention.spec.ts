import {expect,test} from '@playwright/test'
import {execFileSync} from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const root=path.resolve('../../..')
test('HR thay ảnh tháng cũ; file hết hạn giữ công và lịch sử, Staff/Leader không được thay',async({page,browser})=>{
 test.setTimeout(60000)
 const python=process.env.E2E_PYTHON??path.join(root,'.venv',process.platform==='win32'?'Scripts/python.exe':'bin/python')
 const env={...process.env,PYTHONPATH:path.join(root,'apps/mrerp/backend'),DJANGO_SETTINGS_MODULE:'config.settings'}
 fs.mkdirSync(path.join(root,'.impeccable/review'),{recursive:true})
 const capture=async(name:string)=>{
  for(const [label,width,height] of [['desktop',1586,992],['mobile',390,844]] as const){
   await page.setViewportSize({width,height});await page.evaluate(()=>{scrollTo(0,0);return document.fonts.ready})
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy()
   await page.screenshot({path:path.join(root,`.impeccable/review/retention-${name}-${label}.png`),fullPage:true})
  }
  await page.setViewportSize({width:1586,height:992})
 }
 // Without imported attendance the month view links the HR file instead of showing it inline.
 const decodeShownImage=async()=>{const toggle=page.getByRole('button',{name:'Xem file HR',exact:true});if(await toggle.count())await toggle.click();const img=page.locator('.team-board-image img');if(await img.count())await img.first().evaluate((i:HTMLImageElement)=>i.decode())}
 const imagePage=await browser.newPage({viewport:{width:950,height:300}})
 await imagePage.setContent('<html lang="vi"><body style="font:16px Arial;padding:20px"><h2>Bảng công minh họa · Tháng 10/2026</h2><p>Ảnh do HR đăng · Dữ liệu tổng hợp kiểm thử</p><table border="1" cellpadding="14" style="border-collapse:collapse;width:100%"><tr><th>Họ và tên</th><th>Ngày 1</th><th>Ngày 2</th><th>Ngày 3</th></tr><tr><td>Nguyễn Minh Anh</td><td>x</td><td>x/2</td><td>x</td></tr></table></body></html>')
 const image=await imagePage.screenshot();await imagePage.close()
 await page.goto('/');await page.getByLabel('Tài khoản',{exact:true}).fill('hr.demo');await page.getByLabel('Mật khẩu',{exact:true}).fill(process.env.E2E_DEMO_PASSWORD??'Playwright-Only-1234!');await page.getByRole('button',{name:'Đăng nhập MRERP'}).click()
 await expect(page.getByRole('button',{name:'Nghỉ & Công',exact:true})).toBeVisible()
 const csrf=(await page.context().cookies()).find(c=>c.name==='csrftoken')!.value
 const headers={'X-CSRFToken':csrf}
 const options=await(await page.request.get('/api/v1/leave/team-boards/options/')).json()
 const team=options.teams.find((t:{name:string})=>t.name==='Alpha').uuid
 const before=await(await page.request.get(`/api/v1/leave/team-boards/?team_uuid=${team}&month=2026-10&period=month`)).json()
 // Reproduce a publication made by the pre-period client: monthly image.
 const legacy=await page.request.post('/api/v1/leave/team-boards/upload-preview/',{headers,multipart:{team_uuid:team,month:'2026-10',title:'Ảnh bảng công tháng cũ',file:{name:'bang-cong-thang-cu.png',mimeType:'image/png',buffer:image}}})
 expect(legacy.status()).toBe(201);const original=await legacy.json()
 const posted=await page.request.post(`/api/v1/leave/team-boards/${original.uuid}/publish/`,{headers,data:{}});expect(posted.status()).toBe(200);const postedOriginal=await posted.json()
 const open=async(month='2026-10')=>{await page.getByRole('button',{name:'Nghỉ & Công',exact:true}).click();await page.getByRole('button',{name:'Bảng công',exact:true}).click();await page.getByLabel('Tháng bảng công Team').fill(month);await page.getByLabel('Kỳ xem bảng công').selectOption('month')}
 await open();await page.getByLabel('Team bảng công').selectOption({label:'Alpha'});await expect(page.getByRole('button',{name:'Thay ảnh',exact:true})).toBeVisible();await decodeShownImage();await capture('legacy-month')
 await page.getByRole('button',{name:'Thay ảnh',exact:true}).click();await expect(page.getByLabel('Team đăng bảng công')).toHaveCount(0);await expect(page.getByLabel('File bảng công')).toHaveAttribute('accept','.png,.jpg,.jpeg')
 await page.getByLabel('File bảng công').setInputFiles({name:'bang-cong-da-sua.png',mimeType:'image/png',buffer:image});await page.getByRole('button',{name:'Xem trước',exact:true}).click();await expect(page.getByRole('heading',{name:'Kiểm tra ảnh mới',exact:true})).toBeVisible();await decodeShownImage();await capture('legacy-replacement-preview')
 await page.getByRole('button',{name:'Lưu thay đổi',exact:true}).click();await expect(page.locator('.unified-notice')).toContainText('Đã thay ảnh bảng công');await expect(page.getByRole('button',{name:'Thay ảnh',exact:true})).toBeVisible()
 const versions=await(await page.request.get(`/api/v1/leave/team-boards/?team_uuid=${team}&month=2026-10&period=month`)).json();expect(versions).toHaveLength(before.length+2);expect(versions[0].version).toBe(postedOriginal.version+1)
 expect(await(await page.request.get(original.download_url)).body()).toEqual(image)
 execFileSync(python,['-c',"import django; django.setup(); from leave_domain.test_attendance_import import fixture_bytes; from pathlib import Path; Path('tmp/retention-e2e.xlsx').write_bytes(fixture_bytes())"],{cwd:root,env})
 // The monthly Excel publication button was replaced by the HR month import; reproduce the
 // pre-existing September publication through the board API, as done for the October image.
 const staff=execFileSync(python,['-c',"import django; django.setup(); from people_domain.models import Employee; print(Employee.objects.get(employee_code='STF01').pk)"],{cwd:root,env}).toString().trim()
 const sept=await page.request.post('/api/v1/leave/team-boards/upload-preview/',{headers,multipart:{team_uuid:team,month:'2026-09',title:'Bảng công tháng 9',read_attendance:'true',file:{name:'retention-e2e.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:fs.readFileSync(path.join(root,'tmp/retention-e2e.xlsx'))}}})
 expect(sept.status(),await sept.text()).toBe(201)
 const septPublished=await page.request.post(`/api/v1/leave/team-boards/${(await sept.json()).uuid}/publish/`,{headers,data:{mappings:{'00001':staff},replace_existing:true}})
 expect(septPublished.status(),await septPublished.text()).toBe(200)
 const monthly=await(await page.request.get(`/api/v1/leave/team-boards/?team_uuid=${team}&month=2026-09&period=month`)).json()
 execFileSync(python,[path.join(root,'apps/mrerp/frontend/e2e/fixtures/expire_attendance_sources.py'),original.uuid,versions[0].uuid,monthly[0].uuid],{cwd:root,env})
 await page.reload();await open();await page.getByLabel('Team bảng công').selectOption({label:'Alpha'});await expect(page.getByRole('button',{name:'Thay ảnh',exact:true})).toBeVisible();await expect(page.getByRole('link',{name:'Tải ảnh gốc',exact:true})).toHaveCount(0);await expect(page.locator('.unified-input-note')).toContainText('File gốc đã hết thời gian lưu 3 tháng.');await expect(page.locator('.team-board-image img')).toHaveCount(0);await capture('expired-image')
 await open('2026-09');const hrMonth=page.getByRole('region',{name:'Tổng hợp công HR'});await expect(hrMonth).toContainText('Nguyễn Minh Anh');await expect(hrMonth.getByRole('row').filter({hasText:'Nguyễn Minh Anh'})).toContainText('0,5');await expect(page.getByRole('button',{name:'Xem file HR',exact:true})).toHaveCount(0);await capture('expired-month')
 expect((await page.request.get(monthly[0].download_url)).status()).toBe(410)
 for(const user of ['leader.demo','staff.demo']){await page.getByLabel('Xem theo vai trò debug').selectOption(user);await expect(page.getByLabel('Xem theo vai trò debug')).toBeEnabled();await open();await expect(page.locator('.unified-input-note')).toContainText('File gốc đã hết thời gian lưu 3 tháng.');await expect(page.getByRole('button',{name:'Thay ảnh',exact:true})).toHaveCount(0)}
})
