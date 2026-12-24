import {test,expect} from '@playwright/test'
import { pickOption } from './helpers/dropdown'
// User 05/12/2026: "Quản lý đơn hàng đang thiếu bộ lọc theo kỳ (tháng)". The month choice sits in the toolbar and only
// fills Từ ngày / Đến ngày; "Mọi kỳ" clears them.
test('Orders can be filtered by month from the toolbar',async({page})=>{
  await page.clock.setFixedTime(new Date('2026-12-05T10:00:00+07:00'))
  const asked:string[]=[]
  await page.route('**/api/v1/crm/**',route=>{
    const url=route.request().url()
    if(url.includes('/context/')) return route.fulfill({json:{role:'ceo',teams:[{uuid:'t',code:'EDU',name:'EDU'}],employees:[]}})
    if(new URL(url).pathname==='/api/v1/crm/orders/') asked.push(url)
    return route.fulfill({json:{count:1,review_count:0,results:[{uuid:'1',code:'WC-QA',date:'2026-11-03',team_name:'EDU',employee_name:'Nhân sự QA',customer_name:'Khách QA',source:'Webcake',delivery:'Chưa có dữ liệu giao hàng',value:null,lines:[{product:'Sách QA'}]}]}})
  })
  await page.goto('/e2e/fixtures/order-toolbar-qa.html')
  const period=page.getByRole('combobox',{name:'Kỳ',exact:true})
  await expect(period).toBeVisible()
  // User 05/12/2026: the screen opens on the current month, not on every period.
  await expect(period).toHaveText('Tháng 12/2026')
  await expect.poll(()=>asked.at(-1)??'').toContain('from=2026-12-01')
  expect(asked.at(-1)).toContain('to=2026-12-31')
  await period.click()
  await expect(page.getByRole('listbox').getByRole('option').nth(1)).toHaveText('Tháng 12/2026')
  await page.keyboard.press('Escape')
  await pickOption(page, period, 'Tháng 11/2026')
  await expect.poll(()=>asked.at(-1)??'').toContain('from=2026-11-01')
  expect(asked.at(-1)).toContain('to=2026-11-30')
  await expect(page.getByRole('button',{name:'Bộ lọc (2)',exact:true})).toBeVisible()
  expect(new URL(page.url()).searchParams.get('from')).toBe('2026-11-01')
  await page.getByRole('button',{name:'Bộ lọc (2)',exact:true}).click()
  await expect(page.getByLabel('Từ ngày',{exact:true})).toHaveValue('2026-11-01')
  await expect(page.getByLabel('Đến ngày',{exact:true})).toHaveValue('2026-11-30')
  // A hand-picked range is shown as such, not as a month.
  await page.getByLabel('Đến ngày',{exact:true}).fill('2026-11-15')
  await expect(period).toHaveText('1/11/2026 – 15/11/2026')
  await pickOption(page, period, 'Mọi kỳ')
  await expect.poll(()=>asked.at(-1)??'').not.toContain('from=2026')
  await expect(page.getByLabel('Từ ngày',{exact:true})).toHaveValue('')
  // "Mọi kỳ" stays chosen after a reload.
  await page.goto('/e2e/fixtures/order-toolbar-qa.html'+new URL(page.url()).search)
  await expect(period).toHaveText('Mọi kỳ')
  await expect.poll(()=>asked.at(-1)??'').not.toContain('from=2026')
  await page.screenshot({path:'test-results/order-period-desktop.png'})
  await page.setViewportSize({width:375,height:812})
  await expect(period).toBeVisible()
  await page.screenshot({path:'test-results/order-period-mobile.png',fullPage:true})
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})
