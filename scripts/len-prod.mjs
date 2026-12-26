// Đưa main lên web thật (mrecom.vn). GitHub tự chạy, xem .github/workflows/len-prod.yml và docs/guides/len-prod.md
//   node scripts/len-prod.mjs dung <gói.tar.gz>            dựng và đóng gói commit hiện tại, không nối máy chủ
//   node scripts/len-prod.mjs len <gói.tar.gz> <commit>    so với bản đang chạy rồi gửi gói lên
//   node scripts/len-prod.mjs ban | lui                    xem bản đang chạy | về bản trước
// Lệnh nối máy chủ lấy từ LEN_PROD_SSH (mảng JSON).
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { cpSync, createReadStream, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const ROOT = process.env.LEN_PROD_REPO ?? resolve(import.meta.dirname, '..')
const FE = 'apps/mrerp/frontend', BE = 'apps/node-backend'
const NHOM = ['erp', 'crm', 'frontend']

const die = (why) => { console.error(`DỪNG: ${why}`); process.exit(1) }
const git = (...args) => execFileSync('git', ['-c', 'core.quotepath=false', ...args], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 }).trim()
const trongLichSu = (cu, moi) => spawnSync('git', ['merge-base', '--is-ancestor', cu, moi], { cwd: ROOT, stdio: 'ignore' }).status === 0
const ssh = () => { try { const a = JSON.parse(process.env.LEN_PROD_SSH); if (a.length) return a } catch { /* báo ở dưới */ } die('thiếu LEN_PROD_SSH') }

/** File này đổi thì nhóm nào phải thay bản. File không chạy trên web thật trả về rỗng. */
const nhomCua = (f) => {
  if (/\.md$|\.test\.(ts|tsx|mjs)$/.test(f)) return []
  if (f.startsWith(`${FE}/`)) return /^(e2e|mockups)\/|^playwright/.test(f.slice(FE.length + 1)) ? [] : ['frontend']
  if (!f.startsWith(`${BE}/`)) return []
  const p = f.slice(BE.length + 1), o = (...d) => d.some((x) => p.startsWith(`${x}/`))
  if (/^services\/[^/]+-reader\//.test(p)) return ['reader']
  if (o('packages/erp', 'services/erp-api') || /^schema\/erp-/.test(p)) return ['erp']
  if (o('packages/crm', 'services/crm-api') || /^schema\/crm-/.test(p)) return ['crm']
  if (o('packages/core', 'services/workers', 'tools') || ['package.json', 'package-lock.json', 'tsconfig.json'].includes(p)) return ['erp', 'crm']
  return []
}
const doi = (cu, moi) => git('diff', '--no-renames', '--name-only', cu, moi).split('\n').filter(Boolean)

const xem = () => {
  const [cmd, ...a] = ssh(), r = spawnSync(cmd, [...a, 'ban'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
  if (r.status !== 0) die('không xem được bản đang chạy')
  return Object.fromEntries(r.stdout.trim().split('\n').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]))
}
const goi = (lenh, file) => new Promise((done) => {
  const [cmd, ...a] = ssh(), p = spawn(cmd, [...a, lenh], { stdio: [file ? 'pipe' : 'ignore', 'inherit', 'inherit'] })
  if (file) { p.stdin.on('error', () => {}); createReadStream(file).pipe(p.stdin) } // máy chủ có thể từ chối trước khi đọc hết gói
  p.on('close', done)
})

const [viec, file, commit] = process.argv.slice(2)
if (viec === 'dung' && file) {
  if (git('status', '--porcelain', '--untracked-files=no')) die('còn file chưa commit')
  const r = spawnSync('npm run build', { cwd: join(ROOT, FE), shell: true, stdio: 'inherit' })
  if (r.status !== 0) die('dựng giao diện lỗi')
  const tam = mkdtempSync(join(tmpdir(), 'len-prod-'))
  process.on('exit', () => rmSync(tam, { recursive: true, force: true }))
  mkdirSync(join(tam, 'frontend')); mkdirSync(join(tam, 'node'))
  for (const x of ['dist', 'production-server.mjs', 'static-careers.mjs']) cpSync(join(ROOT, FE, x), join(tam, 'frontend', x), { recursive: true, preserveTimestamps: true })
  const tar = execFileSync('git', ['archive', `HEAD:${BE}`, 'package.json', 'package-lock.json', 'tsconfig.json', 'packages', 'services', 'tools', 'schema'], { cwd: ROOT, maxBuffer: 1 << 29 })
  execFileSync('tar', ['xf', '-', '-C', 'node'], { cwd: tam, input: tar })
  execFileSync('find', ['node', '-name', '*.test.ts', '-delete'], { cwd: tam })
  execFileSync('tar', ['czf', 'goi.tar.gz', 'frontend', 'node'], { cwd: tam })
  cpSync(join(tam, 'goi.tar.gz'), resolve(file))
  console.log(`Đã đóng gói ${git('rev-parse', 'HEAD')}`)
} else if (viec === 'len' && file && /^[0-9a-f]{40}$/.test(commit ?? '')) {
  if (!trongLichSu(commit, 'origin/main')) die('commit này chưa có trong main')
  const dang = xem()
  if (dang.lech) die(`có người đổi bản bằng tay mà chưa ghi nhận: ${dang.lech}. Quản trị chạy ghi-nhan.sh trên máy chủ`)
  const can = []
  for (const g of [...NHOM, 'reader']) {
    const cu = dang[g]
    if (cu === commit || trongLichSu(commit, cu)) { console.log(`${g}: đang ở ${cu.slice(0, 7)}, không cũ hơn bản này`); continue }
    if (!trongLichSu(cu, commit)) die(`${g} đang chạy ${cu}, commit đó không nằm trong lịch sử của bản này`)
    const f = doi(cu, commit).filter((x) => nhomCua(x).includes(g))
    if (!f.length) { console.log(`${g}: không đổi từ ${cu.slice(0, 7)}`); continue }
    if (g === 'reader') die(`mã bộ đọc quảng cáo/sàn đổi, phải đưa lên bằng tay rồi ghi nhận:\n  ${f.join('\n  ')}`)
    console.log(`${g}: ${cu.slice(0, 7)} → ${commit.slice(0, 7)}, ${f.length} file`); can.push(`${g}=${cu}`)
    if (doi(cu, commit).some((x) => /^apps\/node-backend\/deploy\/.*\.ya?ml$/.test(x))) console.log('LƯU Ý: file compose trong repo có đổi, máy chủ dùng bản riêng nên không tự đổi theo')
  }
  if (!can.length) { console.log('XONG: không có phần nào của web thật cần đổi'); process.exit(0) }
  if (await goi(`len ${commit} ${can.join(',')}`, file) !== 0) die('chưa lên được, lý do ở trên')
} else if (viec === 'ban' && !file) console.log(xem())
else if (viec === 'lui' && !file) { if (await goi('lui') !== 0) die('chưa quay lui được, lý do ở trên') }
else die('lệnh sai, xem đầu file scripts/len-prod.mjs')
