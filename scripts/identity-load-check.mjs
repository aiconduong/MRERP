import {chromium} from '../apps/mrerp/frontend/node_modules/playwright-core/index.mjs'
import {execFileSync,execFile} from 'node:child_process'
import {promisify} from 'node:util'
import fs from 'node:fs'
import {base,folder,login,request} from './identity_browser_helpers.mjs'
const browser=await chromium.launch()
const results=[]
const accounts=['ceo.pilot','hr.pilot','leader.pilot','staff.pilot','other.pilot','provisioned.pilot','test01.pilot','test02.pilot','test03.pilot','test04.pilot']
const compose=['compose','--env-file','.env.identity-pilot','-p','mrerp-identity-pilot','-f','compose.identity-pilot.yaml']
try {
  const sessions=[]
  for (const name of accounts) sessions.push(await login(browser,name))
  for (const concurrency of [5,10]) {
    const durations=[],errors=[]
    let writes=0,reads=0
    async function wave(seconds,record) {
      const deadline=Date.now()+seconds*1000
      await Promise.all(sessions.slice(0,concurrency).map(async ({context})=>{
        let n=0
        while (Date.now()<deadline) {
          const write=(n++%5===4), start=performance.now()
          const response=await request(context,write?'/api/v1/settings/me/':'/api/v1/people/employees/me/',write?'PATCH':'GET',write?{social_notifications_enabled:true}:undefined)
          if (record) { durations.push(performance.now()-start); write?writes++:reads++; if (response.status()!==200) errors.push(response.status()) }
          await new Promise(resolve=>setTimeout(resolve,200))
        }
      }))
    }
    await wave(30,false)
    // Exercise refresh with genuine IdP tokens; this command rejects any non-pilot DB.
    const code="from django.conf import settings; from identity_domain.models import IdentitySession; from identity_domain.provider import decrypt,encrypt; assert settings.IDENTITY_MODE=='oidc' and settings.DATABASES['default']['NAME']=='mrerp_identity_pilot'; rows=IdentitySession.objects.filter(revoked=False); [(setattr(s,'tokens',encrypt(dict(decrypt(s.tokens),expires_at=0))),s.save(update_fields=['tokens'])) for s in rows]"
    execFileSync('docker',[...compose,'exec','-T','backend','python','manage.py','shell','-c',code],{stdio:'ignore'})
    const samples=[]
    let measuring=true
    const monitor=(async()=>{
      while(measuring) {
        const {stdout}=await promisify(execFile)('docker',['stats','--no-stream','--format','{{json .}}',...['backend','keycloak','db'].map(s=>'mrerp-identity-pilot-'+s+'-1')])
        samples.push(...stdout.trim().split('\n').map(line=>{const s=JSON.parse(line);return {service:s.Name,cpu:s.CPUPerc,memory:s.MemUsage}}))
        await new Promise(resolve=>setTimeout(resolve,5000))
      }
    })()
    try {await wave(60,true)} finally {measuring=false;await monitor}
    durations.sort((a,b)=>a-b)
    const result={concurrency,warmup_seconds:30,measurement_seconds:60,reads,writes,errors:errors.length,p50_ms:+durations[Math.floor(durations.length*.5)].toFixed(2),p95_ms:+durations[Math.floor(durations.length*.95)].toFixed(2),max_ms:+durations.at(-1).toFixed(2),resource_samples:samples,refresh:'real refresh tokens, expiry forced in isolated pilot only'}
    results.push(result); console.log(JSON.stringify({...result,resource_samples:samples.length}))
    if (errors.length) throw Error('OIDC load contained HTTP failures')
  }
  fs.writeFileSync(folder+'/load-result.json',JSON.stringify(results,null,2))
} finally {await browser.close()}
