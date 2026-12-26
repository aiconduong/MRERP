// docker giả cho len-prod.test.mjs: container nằm trong một file JSON, không đụng docker thật.
import { readFileSync, writeFileSync } from 'node:fs'
const F = process.env.DOCKER_GIA, S = JSON.parse(readFileSync(F, 'utf8')), a = process.argv.slice(2)
const luu = () => writeFileSync(F, JSON.stringify(S)), ra = (x) => process.stdout.write(`${x}\n`)
const ten = (x) => x.replace(/^mrerp-prod-|-1$/g, ''), stdin = () => readFileSync(0)
S.nhat = [...(S.nhat ?? []), a.join(' ').slice(0, 400)]; luu()
if (a[0] === 'inspect') {
  const c = S.may[ten(a[3])]; if (!c) process.exit(1)
  if (a[2].includes('.Config.Image')) ra(c.image)
  else if (a[2].includes('config_files')) ra('/r/compose.yaml,/r/compose.node.yaml')
  else if (a[2].includes('config-hash')) ra(c.hash)
  else if (S.hong.includes(`${ten(a[3])} ${c.image}`)) ra('restarting/none/3')
  else ra(`running/${['backend', 'crm-backend', 'frontend'].includes(ten(a[3])) ? 'healthy' : 'none'}/0`)
} else if (a[0] === 'compose') {
  const s = a.at(-1), anh = s === 'frontend' ? process.env.FRONTEND_VPS_IMAGE : process.env.NODE_VPS_IMAGE
  if (a.includes('--hash')) ra(`${s} ${S.hashMoi?.[s] ?? S.may[s].hash}`)
  else if (a.includes('config')) ra(`postgres:16-alpine\n${process.env.NODE_VPS_IMAGE}\n${process.env.FRONTEND_VPS_IMAGE}`)
  else if (a.includes('up')) { if (!S.anh.includes(anh)) process.exit(1); S.may[s].image = anh; S.doi = [...(S.doi ?? []), `${s} ${anh}`]; luu() }
} else if (a[0] === 'image') process.exit(S.anh.includes(a.at(-1)) ? 0 : 1)
else if (a[0] === 'build') { if (a.includes('-')) stdin(); S.anh.push(a[a.indexOf('-t') + 1]); luu() }
else if (a[0] === 'exec' && a.join(' ').includes('pg_dump')) { if (S.dumpHong) process.exit(1); ra('ban sao luu') }
else if (a[0] === 'exec' && a.join(' ').includes('psql')) { if (stdin().includes('LOI')) process.exit(3) }
