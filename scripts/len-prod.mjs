// Đưa commit hiện tại lên prod (mrecom.vn). Hướng dẫn: docs/guides/len-prod.md
//   node scripts/len-prod.mjs          kiểm, dựng, đưa lên
//   node scripts/len-prod.mjs --xem    chỉ kiểm, không đưa lên
//   node scripts/len-prod.mjs --lui    về bản ngay trước
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')
const FE = 'apps/mrerp/frontend', BE = 'apps/node-backend'
const SSH = process.env.LEN_PROD_SSH ? JSON.parse(process.env.LEN_PROD_SSH) : ['ssh', '-o', 'BatchMode=yes', 'mrerp-prod']
// Lỗi kiểu có sẵn từ trước, không chặn.
const KNOWN = ['src/leave/UnifiedAttendance.tsx', 'src/tasks/TaskDetail.tsx', 'src/tasks/TaskWorkspace.tsx', 'packages/crm/src/domain/rewards_leaderboard.ts']

const die = (why) => { console.error(`DỪNG: ${why}`); process.exit(1) }
const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 }).trim()
const gitOk = (...args) => spawnSync('git', args, { cwd: ROOT, stdio: 'ignore' }).status === 0
const remote = (cmd) => {
  const r = spawnSync(SSH[0], [...SSH.slice(1), cmd], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
  if (r.status !== 0) die('không nối được hoặc máy chủ từ chối (xem dòng trên)')
  return r.stdout
}
const run = (cmd, dir) => spawnSync(cmd, { cwd: join(ROOT, dir), shell: true, encoding: 'utf8', maxBuffer: 1 << 26 })

if (process.argv.includes('--lui')) { process.stdout.write(remote('lui')); process.exit(0) }

const state = Object.fromEntries(remote('ban').trim().split('\n').map((line) => line.split('=')))
const old = state.commit, head = git('rev-parse', 'HEAD')
if (state.khop !== 'co') die('prod đang chạy mã chưa có trên GitHub. Báo chủ dự án đồng bộ trước.')
if (git('status', '--porcelain')) die('còn file chưa commit. Commit hoặc cất đi rồi chạy lại.')
git('fetch', '--quiet')
if (!gitOk('rev-parse', '@{u}')) die('nhánh này chưa nối với GitHub. Chạy git push -u trước.')
if (git('rev-parse', '@{u}') !== head) die('GitHub và máy này khác nhau. Chạy git pull rồi git push trước.')
if (head === old) { console.log('Prod đang chạy đúng commit này, không có gì để đưa lên.'); process.exit(0) }
if (!gitOk('merge-base', '--is-ancestor', old, 'HEAD')) die(`commit này thiếu bản đang chạy trên prod (${old.slice(0, 7)}). Gộp nhánh chính vào rồi chạy lại.`)

const changed = git('-c', 'core.quotepath=false', 'diff', '--no-renames', '--name-only', old, 'HEAD').split('\n').filter((f) => f && !/\.test\.(ts|mjs)$/.test(f))
const under = (...dirs) => changed.filter((f) => dirs.some((d) => f === d || f.startsWith(`${d}/`)))

// Phần ảnh hưởng dữ liệu, thư viện hoặc việc chạy nền: lệnh này không đưa lên được.
const owner = [
  ...under(`${BE}/schema`, `${BE}/deploy`, `${BE}/package.json`, `${BE}/package-lock.json`, `${BE}/tsconfig.json`,
    `${BE}/services/workers`, `${BE}/services/facebook-reader`, `${BE}/services/google-ads-reader`, `${BE}/services/shopee-reader`, 'ops'),
  ...changed.filter((f) => /^apps\/node-backend\/(packages|services)\/[^/]+\/package\.json$/.test(f)),
]
if (owner.length) die(`các file này phải do chủ dự án đưa lên:\n  ${owner.join('\n  ')}`)

const parts = []
if (under(`${FE}/src`, `${FE}/public`, `${FE}/index.html`, `${FE}/vite.config.ts`, `${FE}/package.json`, `${FE}/package-lock.json`,
  `${FE}/production-server.mjs`, `${FE}/static-careers.mjs`).length) parts.push('frontend')
if (under(`${BE}/packages/erp`, `${BE}/packages/core`, `${BE}/services/erp-api`).length) parts.push('backend')
if (under(`${BE}/packages/crm`, `${BE}/packages/core`, `${BE}/services/crm-api`).length) parts.push('crm')
if (!parts.length) { console.log('Commit mới không đổi phần nào chạy trên prod.'); process.exit(0) }

console.log(`Từ ${old.slice(0, 7)} lên ${head.slice(0, 7)}: ${git('rev-list', '--count', `${old}..HEAD`)} commit, đổi ${parts.join(', ')}`)
console.log(git('log', '--format=  %h %an: %s', `${old}..HEAD`))
if (parts.includes('crm')) console.log('LƯU Ý: việc chạy nền của CRM (đồng bộ đơn, tính sẵn báo cáo) vẫn dùng mã cũ. Nếu đổi cách tính số, báo chủ dự án.')

const types = (dir, cmd) => {
  console.log(`Kiểm kiểu ${dir}`)
  const r = run(cmd, dir), out = `${r.stdout}${r.stderr}`
  const bad = out.split('\n').filter((l) => /error TS\d+/.test(l) && !KNOWN.some((k) => l.includes(`${k}(`)))
  if (bad.length) die(`lỗi kiểu:\n${bad.slice(0, 20).join('\n')}`)
  if (r.status !== 0 && !/error TS\d+/.test(out)) die(`không chạy được kiểm kiểu:\n${out.slice(-1500)}`)
}
const deps = (dir) => {
  if (existsSync(join(ROOT, dir, 'node_modules')) && !under(`${dir}/package-lock.json`).length) return
  console.log(`Cài thư viện ${dir}`)
  if (run('npm ci --no-audit --no-fund', dir).status !== 0) die(`npm ci lỗi ở ${dir}`)
}

const stage = mkdtempSync(join(tmpdir(), 'len-prod-'))
process.on('exit', () => rmSync(stage, { recursive: true, force: true }))
if (parts.includes('frontend')) {
  deps(FE); types(FE, 'npx tsc -b')
  console.log('Dựng giao diện')
  const r = run('npx vite build', FE)
  if (r.status !== 0) die(`dựng giao diện lỗi:\n${`${r.stdout}${r.stderr}`.slice(-2000)}`)
  mkdirSync(join(stage, 'frontend'))
  cpSync(join(ROOT, FE, 'dist'), join(stage, 'frontend/dist'), { recursive: true })
  for (const f of ['production-server.mjs', 'static-careers.mjs']) cpSync(join(ROOT, FE, f), join(stage, 'frontend', f))
}
if (parts.some((p) => p !== 'frontend')) {
  deps(BE); types(BE, 'npx tsc -p . --noEmit')
  mkdirSync(join(stage, 'node'))
  const dirs = ['packages/core/src']
  if (parts.includes('backend')) dirs.push('packages/erp/src', 'services/erp-api/src')
  if (parts.includes('crm')) dirs.push('packages/crm/src', 'services/crm-api/src')
  for (const d of dirs) cpSync(join(ROOT, BE, d), join(stage, 'node', d), { recursive: true, filter: (f) => !f.endsWith('.test.ts') })
}
if (git('status', '--porcelain')) die('dựng xong thì có file bị đổi hoặc file mới. Xem git status, commit rồi chạy lại.')
if (process.argv.includes('--xem')) { console.log('Kiểm xong, đưa lên được. Chưa đưa gì lên.'); process.exit(0) }

console.log('Đưa lên prod, đừng tắt máy')
const tar = spawn('tar', ['czf', '-', '-C', stage, '.'], { stdio: ['ignore', 'pipe', 'inherit'] })
const ssh = spawn(SSH[0], [...SSH.slice(1), `len ${old} ${head} ${parts.join(',')}`], { stdio: ['pipe', 'inherit', 'inherit'] })
ssh.stdin.on('error', () => {}) // máy chủ từ chối trước khi đọc hết gói: lý do đã in ở trên
tar.stdout.pipe(ssh.stdin)
const code = await new Promise((done) => ssh.on('close', done))
if (code !== 0) die('chưa lên được, lý do ở dòng trên')
