// LOCAL ONLY: clicks the whole way through the packed mockup. node shot.mjs <pictures folder> <file:///page.html>
import { chromium } from '@playwright/test'
import { writeFileSync } from 'node:fs'
const [, , out, url] = process.argv, b = await chromium.launch()
const png = `${out}/qr.png`; writeFileSync(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'))
const innerWidth = v => v.width < 700 ? 'Mở nhanh' : 'Chức năng MRERP'
const run = async (name, viewport) => { const p = await b.newPage({ viewport, hasTouch: viewport.width < 700, isMobile: viewport.width < 700 }), bad = []; p.on('pageerror', e => bad.push(e.message)); p.setDefaultTimeout(6000)
  const shot = n => p.screenshot({ path: `${out}/${name}-${n}.png` }), as = async who => { await p.getByRole('button', { name: who, exact: true }).last().click(); await p.waitForTimeout(700) }
  try { await p.goto(url); await p.getByText('Hoàn tất hồ sơ để dùng app').waitFor(); await p.waitForTimeout(500); await shot('1khoa')
    await p.getByRole('button', { name: 'Gửi HCNS duyệt' }).click(); await p.getByText('Còn thiếu 5 mục.').waitFor(); await p.waitForTimeout(500); await shot('2thieu')
    await p.getByLabel(/^Ngày sinh/).fill('1998-05-20'); await p.getByLabel(/^Email/).fill('an@example.com'); await p.getByLabel(/^Ngân hàng/).fill('MB Bank'); await p.getByLabel(/^Số tài khoản/).fill('0123456789'); await p.getByLabel('Tải ảnh mã QR').setInputFiles(png); await p.getByAltText('Mã QR ngân hàng').waitFor()
    await p.getByLabel('Tôi đã kiểm tra').check(); await p.getByRole('button', { name: 'Gửi HCNS duyệt' }).click(); await p.getByText('Chờ HCNS duyệt hồ sơ').waitFor(); await p.waitForTimeout(400); await shot('3cho')
    await as('HCNS'); await p.getByRole('tab', { name: /Duyệt hồ sơ/ }).click(); await p.getByText('Trần Minh An').first().waitFor(); await p.waitForTimeout(300); await shot('4ds')
    const li = p.locator('li', { hasText: 'Lê Thu Bình' }); await li.getByRole('button', { name: 'Trả lại' }).click(); await li.getByLabel('Cần sửa gì').fill('Sai số tài khoản'); await shot('5tra'); await li.getByRole('button', { name: 'Gửi trả lại' }).click()
    await p.locator('li', { hasText: 'Trần Minh An' }).getByRole('button', { name: 'Duyệt', exact: true }).click(); await p.waitForTimeout(300)
    await as('Nhân sự'); await p.getByRole('navigation', { name: innerWidth(viewport) }).waitFor(); await p.waitForTimeout(400); await shot('6mo')
    console.log(name, 'OK', bad.join(' | '), 'tràn', await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)) } catch (e) { console.log(name, 'HONG', e.message.slice(0, 500), bad.join('|')); await shot('hong') } }
await Promise.all([run('may', { width: 1280, height: 800 }), run('dt', { width: 390, height: 844 })]); await b.close()
