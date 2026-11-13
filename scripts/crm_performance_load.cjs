// Guarded local QA evidence: independent sessions read while a Leader imports.
const { request } = require('../apps/mrerp/frontend/node_modules/playwright')
const { readFileSync, writeFileSync } = require('node:fs')
const { resolve } = require('node:path')
const { execFileSync } = require('node:child_process')
const { performance } = require('node:perf_hooks')
const root = resolve(__dirname, '..'), fixtures = resolve(root, 'tmp/crm-qa')
const baseURL = 'http://127.0.0.1:4197'
const env = Object.fromEntries(readFileSync(resolve(fixtures, '.env'), 'utf8').trim().split(/\r?\n/).map(line => line.split('=')))
const checks = JSON.parse(execFileSync('docker', ['inspect', 'mrecrm-qa-backend-1', 'mrecrm-qa-crm-backend-1'], { encoding: 'utf8' }))
if (!checks.every(c => c.Config.Labels['com.docker.compose.project'] === 'mrecrm-qa') || !checks.some(c => c.Config.Env.includes('CRM_DB_NAME=mrecrm_qa')) || !checks.some(c => c.Config.Env.includes('POSTGRES_DB=mrerp_qa_crm'))) throw Error('Isolated QA databases required')
const pause = ms => new Promise(r => setTimeout(r, ms))
async function csrf(api) { return (await api.storageState()).cookies.find(c => c.name === 'csrftoken').value }
async function login(username) {
  const api = await request.newContext({ baseURL })
  await api.get('/api/v1/auth/session/')
  const response = await api.post('/api/v1/auth/login/', { headers: { 'X-CSRFToken': await csrf(api) }, data: { username, password: env.QA_DEMO_PASSWORD } })
  if (!response.ok()) throw Error('QA login failed')
  return api
}
const samples = [readFileSync(resolve(fixtures, 'performance-ALPHA.xlsx')), readFileSync(resolve(fixtures, 'performance-load.xlsx'))]
function stats(times) {
  const values = [...times].sort((a, b) => a - b)
  return { count: values.length, p50_ms: +values[Math.floor(values.length * .5)]?.toFixed(2), p95_ms: +values[Math.floor(values.length * .95)]?.toFixed(2), max_ms: +values.at(-1)?.toFixed(2) }
}
async function level(sessions) {
  const apis = await Promise.all(Array.from({ length: sessions }, (_, i) => login(`ads.qa${String(i + 1).padStart(2, '0')}`)))
  const writer = await login('leader.demo'), ctx = await (await writer.get('/api/v1/crm/context/')).json()
  const month = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).slice(0, 7)
  const warm = 15000, measured = 60000, start = performance.now(), deadline = start + warm + measured
  const times = [], imports = [], errors = [], resources = []
  let iterations = 0
  await Promise.all([
    ...apis.map(async (api, index) => {
      while (performance.now() < deadline) {
        const at = performance.now()
        const path = iterations++ % 2 ? `/api/v1/crm/performance/?team=${ctx.team_uuid}&month=${month}` : '/api/v1/crm/reports/'
        try { const response = await api.get(path); const body = await response.json(); if (!response.ok() || (body.results && !Array.isArray(body.results))) errors.push({ session: index + 1, status: response.status() }) } catch { errors.push({ session: index + 1, status: 'transport' }) }
        if (at >= start + warm) times.push(performance.now() - at)
        await pause(400)
      }
    }),
    (async () => {
      let turn = 0
      while (performance.now() < deadline) {
        const at = performance.now(), headers = { 'X-CSRFToken': await csrf(writer) }
        try {
          const response = await writer.post('/api/v1/crm/imports/', { headers, multipart: { kind: 'performance', file: { name: 'QA-performance.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: samples[turn++ % 2] } } })
          const preview = await response.json()
          if (!response.ok() || preview.errors?.length) errors.push({ operation: 'preview', status: response.status() })
          else {
            const commit = await writer.post(`/api/v1/crm/imports/${preview.uuid}/commit/`, { headers, data: { version: preview.version, reason: 'Synthetic isolated QA load' } })
            if (!commit.ok()) errors.push({ operation: 'commit', status: commit.status() })
            if (at >= start + warm) imports.push(performance.now() - at)
          }
        } catch { errors.push({ operation: 'import', status: 'transport' }) }
        await pause(5000)
      }
    })(),
    (async () => {
      while (performance.now() < deadline) {
        const sample = execFileSync('docker', ['stats', '--no-stream', '--format', '{{json .}}', 'mrecrm-qa-backend-1', 'mrecrm-qa-crm-backend-1'], { encoding: 'utf8' }).trim().split(/\r?\n/).map(line => JSON.parse(line))
        resources.push(sample.map(({ Name, CPUPerc, MemUsage }) => ({ name: Name, cpu: CPUPerc, memory: MemUsage })))
        await pause(15000)
      }
    })(),
  ])
  await Promise.all([...apis, writer].map(api => api.dispose()))
  const result = { sessions, warmup_seconds: warm / 1000, measured_seconds: measured / 1000, reads: stats(times), imports: stats(imports), errors, resources }
  console.log(JSON.stringify({ ...result, resources: undefined }))
  return result
}
;(async () => {
  const results = [await level(5), await level(10)]
  writeFileSync(resolve(fixtures, 'performance-load-results.json'), JSON.stringify({ scope: 'Isolated local QA; not a production SLA', results }, null, 2))
  if (results.some(r => r.errors.length)) process.exitCode = 1
})().catch(() => { console.error('QA load failed; no credential output.'); process.exitCode = 1 })
