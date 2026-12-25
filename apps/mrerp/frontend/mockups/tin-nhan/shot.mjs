// LOCAL ONLY: clicks through the packed mockup. node shot.mjs <pictures folder> <file:///page.html>
import { chromium } from '@playwright/test'
const [, , out, url] = process.argv, b = await chromium.launch()
const run = async (name, size, steps) => { const p = await b.newPage({ viewport: size }), bad = []; p.on('pageerror', e => bad.push(e.message)); p.setDefaultTimeout(8000)
  try { await p.goto(url); await steps(p, n => p.screenshot({ path: `${out}/${name}-${n}.png` })); console.log(name, 'OK', bad.join(' | '), 'tràn ngang', await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)) } catch (e) { console.log(name, 'FAIL', String(e.message).slice(0, 200), bad.join(' | ')) } await p.close() }
const steps = async (p, shot) => {
  const log = p.getByRole('log'); await p.getByRole('button', { name: /^(?!Tùy chọn).*Team Education/ }).first().click(); await log.getByText('Cho em xin').waitFor(); await p.waitForTimeout(900); await shot('duoi')
  await log.getByText('Mấy vé thế').evaluate(e => e.scrollIntoView({ block: 'center' })); await p.waitForTimeout(400); await shot('anh')
  const old = log.locator('div.group', { hasText: 'Tin này gửi từ 3 ngày' }); await old.hover(); await old.getByRole('button', { name: 'Tùy chọn tin nhắn' }).click(); await p.waitForTimeout(400); await shot('thuhoi')
  await p.getByRole('menuitem', { name: 'Thu hồi với mọi người' }).click(); await p.getByRole('dialog').getByRole('button', { name: 'Thu hồi' }).click(); await log.getByText('Tin nhắn đã thu hồi').waitFor()
  await p.getByRole('button', { name: 'Nhãn dán', exact: true }).click(); await p.waitForTimeout(400); await shot('bo'); await p.getByRole('menuitemradio', { name: 'Biểu tượng' }).click(); await p.waitForTimeout(200); await shot('bieutuong')
  await p.keyboard.press('Escape'); const box = p.getByPlaceholder(/Nhập tin nhắn/), tips = p.getByRole('group', { name: 'Gợi ý nhãn dán' })
  await box.fill('hahaha'); await tips.waitFor(); await p.waitForTimeout(500); await shot('goiy'); await box.fill('huhu'); await p.waitForTimeout(300); await shot('goiy2')
  await tips.getByRole('button', { name: 'Gửi nhãn dán Hu hu' }).click(); await log.getByRole('img', { name: 'Nhãn dán Hu hu' }).waitFor(); if (await box.inputValue()) throw Error('ô nhập còn chữ')
}
await Promise.all([run('may', { width: 1280, height: 800 }, steps), run('dt', { width: 390, height: 844 }, steps)]); await b.close()
