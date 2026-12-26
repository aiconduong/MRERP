// LOCAL ONLY: clicks through the packed mockup. node shot.mjs <pictures folder> <file:///page.html>
import { chromium } from '@playwright/test'
const [, , out, url] = process.argv, b = await chromium.launch()
const run = async (name, size, steps) => { const phone = size.width < 700, p = await b.newPage({ viewport: size, hasTouch: phone, isMobile: phone }), bad = []; p.on('pageerror', e => bad.push(e.message)); p.on('console', m => { if (m.type() === 'error') bad.push(m.text().slice(0, 160)) }); p.setDefaultTimeout(8000)
  const wide = () => p.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  try { await p.goto(url); await steps(p, async n => { await p.screenshot({ path: `${out}/${name}-${n}.png` }); const w = await wide(); if (w > 0) console.log(name, n, 'TRÀN NGANG', w) }, phone); console.log(name, 'OK', bad.join(' | ')) } catch (e) { await p.screenshot({ path: `${out}/${name}-FAIL.png` }); console.log(name, 'FAIL', String(e.message).slice(0, 300), bad.join(' | ')) } await p.close() }
const steps = async (p, shot, phone) => {
  const log = p.getByRole('log'), row = n => p.getByRole('button', { name: new RegExp(`^(?!Tùy chọn|Tới tin).*${n}`) }).first(), back = async () => { if (phone) { await p.getByRole('button', { name: 'Quay lại' }).click(); await p.waitForTimeout(300) } }
  await p.waitForTimeout(3200); await shot('ds'); await row('Lê Thu Bình').click()
  await log.getByText('Em gửi báo cáo trong chiều nay').waitFor(); await p.waitForTimeout(600); await shot('rieng')
  if (!(await p.getByLabel(/^Đã xem: Lê Thu Bình/).count())) throw Error('thiếu mặt đã xem')
  const box = p.getByPlaceholder(/Nhập tin nhắn/); await box.fill('Chị ơi em gửi rồi nhé'); await p.getByRole('button', { name: 'Gửi', exact: true }).click()
  await p.getByRole('status', { name: /đang gõ/ }).waitFor(); await shot('danggo'); await log.getByText(/Ok em nhé|Chị xem rồi/).waitFor(); await p.waitForTimeout(500); await shot('traloi')
  await p.getByRole('button', { name: 'Tìm trong cuộc trò chuyện' }).click(); await p.getByRole('search').getByRole('textbox').fill('bao cao'); await p.getByText(/^1\/\d+$/).waitFor(); await p.waitForTimeout(400); await shot('tim')
  await p.getByRole('button', { name: 'Kết quả cũ hơn' }).click(); await p.getByText(/^2\/\d+$/).waitFor(); await p.getByRole('button', { name: 'Đóng tìm kiếm' }).click()
  await back(); await row('Phạm Quốc Cường').click(); await log.getByText('Tí họp xong').waitFor(); await p.waitForTimeout(400); await shot('dagui'); if (!(await log.getByText(/· Đã gửi/).count())) throw Error('thiếu Đã gửi')
  await back(); await p.getByRole('searchbox', { name: 'Tìm cuộc trò chuyện' }).or(p.getByLabel('Tìm cuộc trò chuyện')).first().fill('hoa don'); await p.getByText('Tin nhắn', { exact: true }).last().waitFor(); await p.waitForTimeout(300); await shot('timchung')
  await p.getByRole('button', { name: /^Tới tin của Trâm/ }).click(); await log.getByText('Kế toán cần hóa đơn').waitFor(); await p.waitForTimeout(500); await shot('nhom')
  if (!(await p.getByRole('group', { name: 'Tin đã ghim' }).count())) throw Error('thiếu thanh ghim')
  await p.getByRole('button', { name: /Xem 2 tin ghim/ }).click(); await p.waitForTimeout(200); await shot('ghim')
  await p.getByTitle('Tới tin đã ghim').last().click(); await p.waitForTimeout(600); await shot('toighim')
  const old = log.locator('div.group', { hasText: 'Mã test mới đang win' }); await old.scrollIntoViewIfNeeded()
  if (phone) { const r = await old.getByText('Mã test mới').boundingBox(), c = await p.context().newCDPSession(p); await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: r.x + 40, y: r.y + 12 }] }); await p.waitForTimeout(700); await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }) } else { await old.hover(); await old.getByRole('button', { name: 'Tùy chọn tin nhắn' }).click() }
  await p.waitForTimeout(400); await shot('menu'); await p.getByRole('menuitem', { name: 'Ghim' }).click(); await p.getByRole('button', { name: /Xem 3 tin ghim|Thu gọn tin ghim/ }).waitFor()
  await p.waitForTimeout(3600); await p.getByLabel(/^Đã xem: /).last().click(); await p.getByRole('menu', { name: 'Đã xem' }).waitFor(); await shot('daxem')
}
await Promise.all([run('may', { width: 1280, height: 800 }, steps), run('dt', { width: 390, height: 844 }, steps)]); await b.close()
