// Chạy các bài bấm thử không cần máy chủ thật: node e2e/chay-tren-ci.mjs <phần>/<tổng>
// File trong chua-chay-tren-ci.txt bị bỏ qua. Bài mới tự được chạy.
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'

const [part, total] = process.argv[2].split('/').map(Number)
const skipped = readFileSync(new URL('chua-chay-tren-ci.txt', import.meta.url), 'utf8')
  .split(/\r?\n/).map(line => line.replace(/#.*/, '').trim()).filter(Boolean)
const all = readdirSync(new URL('.', import.meta.url)).filter(name => name.endsWith('.spec.ts')).sort()
const missing = skipped.filter(name => !all.includes(name))
if (missing.length) { console.error(`chua-chay-tren-ci.txt có file không tồn tại: ${missing.join(', ')}`); process.exit(1) }

const specs = all.filter(name => !skipped.includes(name)).filter((_, i) => i % total === part - 1)
console.log(`Chạy ${specs.length} file, bỏ qua ${skipped.length} file trên tổng ${all.length}`)
const run = spawnSync('npx', ['playwright', 'test', '--reporter=list,json', ...specs.map(name => `e2e/${name}`)],
  { stdio: 'inherit', env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_NAME: 'ket-qua-e2e.json' } })
process.exit(run.status ?? 1)
