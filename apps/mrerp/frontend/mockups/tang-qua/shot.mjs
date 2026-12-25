import { chromium } from '@playwright/test'
// node shot.mjs <thư mục ảnh> <đường dẫn file:// của mockup>
const [, , out, f] = process.argv, b = await chromium.launch(), big = { width: 1280, height: 800 }, small = { width: 390, height: 844 }
const run = async (name, fn, viewport = big, extra = {}) => {
  const p = await (await b.newContext({ viewport, ...extra })).newPage(); p.setDefaultTimeout(9000)
  p.on('pageerror', e => console.log(name, 'ERR', e.message)); p.on('console', m => m.type() === 'error' && !m.text().includes('FILE_NOT_FOUND') && console.log(name, 'CON', m.text().slice(0, 160)))
  try { await p.goto(f); await fn(p, n => p.screenshot({ path: `${out}/${name}-${n}.png` })); console.log(name, 'OK') } catch (e) { console.log(name, 'FAIL', e.message.split('\n').slice(0, 3).join(' | ')); await p.screenshot({ path: `${out}/${name}-fail.png` }) }
  await p.close()
}
const openGive = p => p.locator('.reward-toolbar').getByRole('button', { name: 'Tặng sao' }).click()
const give = async (p, gift) => { if (!await p.locator('dialog[open]').count()) await openGive(p); await p.getByLabel('Tìm người nhận').click(); await p.getByRole('option', { name: /Lê Thu Bình/ }).click(); await p.getByRole('radio', { name: gift }).click(); await p.getByLabel('Lời nhắn').fill('Chốt 3 camp trong một tuần, làm rất chắc tay!'); await p.getByRole('button', { name: new RegExp(`Tặng ${gift.split(',')[0]}`) }).click(); await p.getByTestId('gift-effect').waitFor() }
const jobs = [
  () => run('hoa', async (p, s) => { await openGive(p); await p.getByRole('radio').first().waitFor(); await p.waitForTimeout(400); await s('chon'); await give(p, 'Hoa hồng, 1 sao'); await p.waitForTimeout(1300); await s('1'); await p.getByTestId('gift-effect').waitFor({ state: 'detached' }); await p.waitForTimeout(300); await s('xong') }),
  () => run('tim', async (p, s) => { await give(p, 'Trái tim, 5 sao'); await p.waitForTimeout(1500); await s('1'); await p.keyboard.press('Escape'); await p.waitForTimeout(200); console.log('Esc: hiệu ứng', await p.getByTestId('gift-effect').count(), 'hộp tặng còn mở', await p.locator('dialog[open]').count()) }),
  () => run('hop', async (p, s) => { await give(p, 'Hộp quà, 10 sao'); for (const n of [1, 2, 3, 4]) { await p.waitForTimeout(450); await s(n) } }),
  () => run('vuong-mien', async (p, s) => { await give(p, 'Vương miện, 20 sao'); await p.waitForTimeout(1500); await s('1') }),
  () => run('ten-lua', async (p, s) => { await give(p, 'Tên lửa, 50 sao'); for (const n of [1, 2, 3, 4, 5, 6]) { await p.waitForTimeout(350); await s(n) } }),
  () => run('nhan', async (p, s) => { const fx = p.getByTestId('gift-effect'); await p.getByRole('button', { name: 'Nhận quà' }).click(); await fx.waitFor(); await p.waitForTimeout(1900); await s('1'); for (let i = 0; i < 3; i++) { await fx.click(); await p.waitForTimeout(350) } await s('2'); await p.getByRole('button', { name: 'Mở tiếp (2)' }).click(); await fx.waitFor(); await fx.click(); await p.getByRole('button', { name: 'Xem tủ quà' }).click(); await p.waitForTimeout(500); await s('3') }),
  () => run('dt', async (p, s) => { await openGive(p); await p.getByRole('radio').first().waitFor(); await p.waitForTimeout(400); await s('chon'); await give(p, 'Tên lửa, 50 sao'); await p.waitForTimeout(1150); await s('ten-lua'); await p.getByTestId('gift-effect').waitFor({ state: 'detached' }); await p.keyboard.press('Escape'); await p.getByRole('button', { name: 'Nhận quà' }).click(); await p.getByTestId('gift-effect').waitFor(); await p.waitForTimeout(1900); await s('nhan'); for (let i = 0; i < 3; i++) { await p.getByTestId('gift-effect').click(); await p.waitForTimeout(350) } await p.getByRole('button', { name: 'Tủ quà của tôi' }).click(); await p.getByLabel('Tủ quà').waitFor(); await p.waitForTimeout(400); await s('tu'); console.log('tràn ngang', await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)) }, small),
  () => run('giam', async (p, s) => { await give(p, 'Tên lửa, 50 sao'); await p.waitForTimeout(500); await s('1') }, big, { reducedMotion: 'reduce' }),
]
for (let i = 0; i < jobs.length; i += 4) await Promise.all(jobs.slice(i, i + 4).map(j => j()))
await b.close()
