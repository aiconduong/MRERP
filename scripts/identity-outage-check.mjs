import {chromium} from '../apps/mrerp/frontend/node_modules/playwright-core/index.mjs'
import {execFileSync} from 'node:child_process'
import fs from 'node:fs'
import {base,folder,login,request,check} from './identity_browser_helpers.mjs'
const compose=['compose','--env-file','.env.identity-pilot','-p','mrerp-identity-pilot','-f','compose.identity-pilot.yaml']
const docker=(...args)=>execFileSync('docker',[...compose,...args],{stdio:'ignore'})
const browser=await chromium.launch()
let stopped=false
try {
  const ceo=await login(browser,'ceo.pilot')
  const hr=await login(browser,'hr.pilot')
  const other=await login(browser,'other.pilot')
  docker('stop','keycloak'); stopped=true
  await check(await request(ceo.context,'/api/v1/auth/session/'),[503],'IdP outage fail closed')
  await check(await request(ceo.context,'/api/v1/public/recruitment/openings/'),[200],'public careers independent')
  await check(await request(ceo.context,'/api/v1/crm/orders/'),[503],'CRM fail closed')
  // Trusted fixture invocation simulates a lock whose network call fails after its local gate commits.
  const script="from django.conf import settings\nfrom people_domain.models import Employee\nfrom identity_domain.accounts import operate\nfrom identity_domain.provider import IdentityUnavailable\nassert settings.DATABASES['default']['NAME']=='mrerp_identity_pilot' and settings.IDENTITY_MODE=='oidc'\ne=Employee.objects.get(employee_code='PILOT-005')\na=Employee.objects.get(employee_code='PILOT-002').identity_user\ntry:\n operate(actor=a,employee=e,action='lock')\nexcept IdentityUnavailable:\n pass\ne.refresh_from_db()\nassert not e.identity_user.is_active and e.identity_user.identitylink.sync_state=='retry_required'"
  docker('exec','-T','backend','python','manage.py','shell','-c',script)
  const denied=await request(other.context,'/api/v1/auth/session/')
  if (denied.status()===200 && (await denied.json()).authenticated) throw Error('Failed lock retained access')
  const result=await request(ceo.context,'/api/v1/auth/logout/','POST')
  await check(result,[200],'local logout while IdP offline')
  await ceo.page.goto(base+(await result.json()).logout_url)
  if (!ceo.page.url().includes('logout_incomplete')) throw Error('Partial logout was not disclosed')
  docker('start','keycloak'); stopped=false
  for(let n=0;n<90;n++) {
    try { if ((await fetch('http://127.0.0.1:8083/realms/mrerp-pilot/.well-known/openid-configuration')).ok) break } catch {}
    await new Promise(resolve=>setTimeout(resolve,1000))
  }
  let synced=false
  for (let n=0;n<90;n++) {
    const r=await request(hr.context,'/api/v1/people/employees/?search=PILOT-005')
    if (r.status()===200) {
      const employee=(await r.json()).results.find(e=>e.employee_code==='PILOT-005')
      if (employee?.identity_sync_state==='ready' && employee.account_active===false) {
        await check(await request(hr.context,`/api/v1/people/employees/${employee.uuid}/account/unlock/`,'POST'),[200],'unlock after worker retry')
        synced=true; break
      }
    }
    await new Promise(resolve=>setTimeout(resolve,1000))
  }
  if (!synced) throw Error('Worker did not retry the failed lock')
  fs.writeFileSync(folder+'/outage-result.json',JSON.stringify({protected:503,crm:503,public_careers:200,local_lock:'blocked while IdP down',logout:'local session removed; partial Identity logout disclosed',worker_retry:'confirmed ready after IdP restarted'},null,2))
  console.log('PASS: IdP outage, public isolation, local lock, partial logout and real worker retry')
} finally {if(stopped)docker('start','keycloak');await browser.close()}
