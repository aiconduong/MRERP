import { test, expect } from '@playwright/test'
import { defaultCRMTeam, withDefaultCRMTeam, crmNavigationContext, crmTeamOptions } from '../src/crm/team-selection'
import type { CRMContext } from '../src/crm/crm-api'

const teams = [{uuid:'backoffice',code:'BACKOFFICE',name:'BackOffice'}, {uuid:'edu',code:'EDU',name:'EDU'}, {uuid:'trend',code:'TREND_ADS',name:'Trend Ads'}]
const base: CRMContext = {employee_uuid:'person',display_name:'QA',role:'viewer',team_uuid:'trend',teams,employees:[]}
test('One default policy, no implicit permission or reset of explicit selection', () => {
  expect(defaultCRMTeam(base)).toBe('trend')
  expect(defaultCRMTeam({...base,role:'ceo'})).toBe('edu')
  expect(defaultCRMTeam({...base,team_uuid:'backoffice'})).toBe('edu')
  expect(defaultCRMTeam({...base,team_uuid:null})).toBe('')
  expect(defaultCRMTeam({...base,role:'ceo',teams:[teams[2]]})).toBe('')
  expect(defaultCRMTeam({...base,default_team_uuid:'outside'})).toBe('')
  expect(defaultCRMTeam({...base,default_team_uuid:null})).toBe('')
  for (const value of ['','edu','outside']) expect(withDefaultCRMTeam(new URLSearchParams({team:value}),base).get('team')).toBe(value)
  expect(withDefaultCRMTeam(new URLSearchParams(),base).get('team')).toBe('trend')
  const backoffice = crmNavigationContext({...base,team_uuid:'backoffice'})
  expect(backoffice.teams.map(t=>t.code)).toEqual(['EDU','TREND_ADS'])
  expect(backoffice.default_team_uuid).toBe('edu')
  expect(backoffice.team_uuid).toBe('backoffice')
  expect(base.teams).toHaveLength(3)
  const split=[...teams,{uuid:'old-trend',code:'TREND',name:'Trend'},{uuid:'trend-test',code:'TREND_TEST',name:'Trend Test'}]
  // ADR-0092: Trend Test and Sàn stay in ERP but are hidden from CRM.
  expect(crmTeamOptions([...split,{uuid:'san',code:'SAN',name:'Sàn'}]).map(t=>t.code)).toEqual(['EDU','TREND_ADS'])
  expect(split).toHaveLength(5)
})

for (const role of ['own','ceo','backoffice'] as const) {
  test(`${role}: defaults across CRM, clear and deep link remain explicit`, async ({page,context}) => {
    const selected = role === 'own' ? 'trend' : 'edu'
    const ctx = {...base,teams:[...teams,{uuid:'old-trend',code:'TREND',name:'Trend'},{uuid:'trend-test',code:'TREND_TEST',name:'Trend Test'}],role:role==='ceo'?'ceo':'viewer',team_uuid:role==='backoffice'?'backoffice':'trend'}
    await context.route('**/api/**', async route => {
      const path = new URL(route.request().url()).pathname
      if (path.endsWith('/auth/session/')) return route.fulfill({json:{authenticated:true,username:'qa',display_name:'QA',capabilities:[],product_entitlements:[]}})
      if (path.endsWith('/crm/context/')) return route.fulfill({json:ctx})
      if (path.endsWith('/webcake/manage/')) return route.fulfill({json:{teams:teams.map(t=>({...t,pages:0,unassigned:0,attention:0,page_search:''})),people:[],configurations:[],api_filters:[],unverified_pages:0}})
      if (path.endsWith('/reports/')) return route.fulfill({json:{source:'facebook_sheet',metrics:{count:0,value:null,ad_cost:null},groups:{},definitions:''}})
      return route.fulfill({json:{count:0,results:[],version:'1'}})
    })
    for (const path of ['/crm/orders','/crm/ads','/crm/reports']) {
      await page.goto(path)
      await expect.poll(()=>new URL(page.url()).searchParams.get('team')).toBe(selected)
      await expect(page.getByRole('button',{name:'BackOffice',exact:true})).toHaveCount(0)
      await expect(page.getByRole('button',{name:'Trend',exact:true})).toHaveCount(0)
      if (path === '/crm/orders') {
        await page.getByRole('combobox',{name:'Team',exact:true}).click()
        await expect(page.getByRole('listbox')).toBeVisible()
      }
      await expect(page.getByRole('option',{name:'BackOffice',exact:true})).toHaveCount(0)
      await expect(page.getByRole('option',{name:'Trend',exact:true})).toHaveCount(0)
      if (path === '/crm/orders') await page.keyboard.press('Escape')
    }
    await page.goto('/crm/reports?team=')
    await expect(page.getByText('Chọn Team', {exact:false}).last()).toBeVisible()
    expect(new URL(page.url()).searchParams.get('team')).toBe('')
    await page.reload()
    await expect.poll(()=>new URL(page.url()).searchParams.get('team')).toBe('')
    await page.goto('/crm/ads?team=')
    await expect(page.getByRole('heading',{name:'Chọn Team để xem chi phí'})).toBeVisible()
    await page.goto('/crm/orders?team=backoffice')
    await expect.poll(()=>new URL(page.url()).searchParams.get('team')).toBe('backoffice')
    await page.goto('/crm/webcake')
    await expect(page.locator('.cx-head h1')).toHaveText(selected==='edu'?'EDU':'Trend Ads')
    await page.getByRole('button',{name:/^Tất cả Team/}).click()
    await expect(page.locator('.wc-heading h1')).toHaveText('Cấu hình kết nối')
    await expect(page.getByText('BackOffice',{exact:true})).toHaveCount(0)
    await page.reload()
    await expect(page.locator('.wc-heading h1')).toHaveText('Cấu hình kết nối')
  })
}
