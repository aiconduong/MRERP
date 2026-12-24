import { chromium } from '@playwright/test'
// node shot.mjs <thư mục ảnh> <đường dẫn file:// của mockup>
const out = process.argv[2], f = process.argv[3]
const b = await chromium.launch()
const run = async (name, fn, size = { width: 1366, height: 900 }) => {
  const p = await (await b.newContext({ viewport: size })).newPage(); p.setDefaultTimeout(8000)
  p.on('pageerror', e => console.log(name, 'ERR', e.message)); p.on('console', m => m.type() === 'error' && console.log(name, 'CON', m.text().slice(0, 200)))
  await p.goto(f); try { await fn(p); console.log(name, 'OK') } catch (e) { console.log(name, 'FAIL', e.message.split('\n').slice(0, 4).join(' | ')); await p.screenshot({ path: `${out}/${name}-fail.png` }) }
  await p.close()
}
const over = p => p.evaluate(() => document.documentElement.scrollWidth - innerWidth)
await Promise.all([
  run('feed', async p => {
    await p.getByTestId('birthday-today').waitFor(); await p.waitForTimeout(500); await p.screenshot({ path: `${out}/1-bang-tin.png` })
    console.log('wall posts on feed:', await p.getByText('Sinh nhật vui vẻ chị Bình').count())
    await p.getByRole('button', { name: 'Chúc mừng sinh nhật' }).click()
    await p.getByTestId('wall-birthday').waitFor(); await p.waitForTimeout(500)
    console.log('prefilled:', await p.getByLabel('Nội dung').inputValue())
    await p.screenshot({ path: `${out}/2-trang-sinh-nhat.png` })
    await p.getByRole('button', { name: 'Đăng', exact: true }).click(); await p.getByRole('article', { name: 'Bài của Trần Minh An' }).first().waitFor(); await p.waitForTimeout(400)
    console.log('wishes line:', await p.getByTestId('wall-birthday').innerText())
    await p.mouse.wheel(0, 700); await p.waitForTimeout(500); console.log('bars', await p.evaluate(() => [...document.querySelectorAll('header, .wl-bar')].map(e => [e.className.slice(0, 30), getComputedStyle(e).position, Math.round(e.getBoundingClientRect().top), Math.round(e.getBoundingClientRect().bottom)].join(' ')).join(' | '))); await p.screenshot({ path: `${out}/3-cuon-xuong.png` }); await p.getByRole('tab', { name: 'Ảnh' }).click(); await p.waitForTimeout(400); await p.screenshot({ path: `${out}/3b-anh.png` }); await p.locator('.wl-tile').nth(1).click(); await p.waitForTimeout(900); console.log('photo -> post tab:', await p.getByRole('tab', { name: /Dòng thời gian/ }).getAttribute('aria-selected')); await p.evaluate(() => scrollTo(0, 0))
    await p.getByRole('button', { name: 'Nhắn tin' }).click(); await p.getByRole('heading', { name: 'Tin nhắn' }).waitFor(); await p.getByPlaceholder(/Nhập tin|Aa|tin nhắn/i).first().fill('Chúc mừng sinh nhật Bình nha!'); await p.keyboard.press('Enter'); await p.getByText('Chúc mừng sinh nhật Bình nha!').first().waitFor(); await p.waitForTimeout(300)
    await p.screenshot({ path: `${out}/4-nhan-tin.png` })
    await p.getByRole('button', { name: 'Lê Thu Bình', exact: true }).first().click(); await p.getByRole('heading', { name: 'Lê Thu Bình' }).waitFor(); console.log('chat name -> wall OK')
    await p.getByRole('button', { name: 'Quay lại' }).click(); await p.getByRole('heading', { name: 'Tin nhắn' }).waitFor(); console.log('back -> chat OK')
  }),
  run('mine', async p => {
    await p.locator('[data-mock-bar]').getByRole('button', { name: 'Trang của tôi' }).click(); await p.getByRole('heading', { name: 'Trần Minh An' }).waitFor(); await p.waitForTimeout(500)
    console.log('message button on own wall:', await p.getByRole('button', { name: 'Nhắn tin' }).count())
    await p.screenshot({ path: `${out}/5-trang-cua-toi.png` })
    const post = p.getByRole('article', { name: 'Bài của Phạm Quốc Cường' }); await post.getByRole('button', { name: 'Tùy chọn bài viết' }).click(); console.log('owner can delete other\'s post:', await p.getByRole('menuitem', { name: 'Xóa bài viết' }).count(), 'edit:', await p.getByRole('menuitem', { name: 'Chỉnh sửa bài viết' }).count())
    await p.keyboard.press('Escape'); await p.mouse.click(5, 5)
    await post.count()
  }),
  run('tabs', async p => {
    await p.locator('[data-mock-bar]').getByRole('button', { name: 'Trang của người có sinh nhật' }).click(); await p.getByRole('heading', { name: 'Lê Thu Bình' }).waitFor(); await p.waitForTimeout(400)
    console.log('meta gone:', await p.getByText(/Vào công ty|Sinh nhật \d/).count())
    await p.getByRole('tab', { name: /Lưu bút/ }).click(); await p.waitForTimeout(400); await p.screenshot({ path: `${out}/8-luu-but.png` })
    await p.getByRole('tab', { name: /Sao/ }).click(); await p.waitForTimeout(400); await p.screenshot({ path: `${out}/9-sao.png` })
    await p.getByRole('tab', { name: /Ảnh/ }).click(); await p.waitForTimeout(400); await p.screenshot({ path: `${out}/10-anh.png` })
    await p.getByRole('tab', { name: /Lưu bút/ }).click(); await p.getByRole('button', { name: /Mở lưu bút của Vũ Thị Hà/ }).click(); await p.getByRole('article', { name: 'Bài của Vũ Thị Hà' }).waitFor(); console.log('note -> post OK')
    await p.getByRole('button', { name: 'Bùi Văn Khánh' }).first().click().catch(() => {});
  }),
  run('empty', async p => {
    await p.getByRole('button', { name: 'Bùi Văn Khánh' }).first().click(); await p.getByRole('heading', { name: 'Bùi Văn Khánh' }).waitFor(); await p.waitForTimeout(400)
    for (const [tab, file] of [[/Lưu bút/, '11-trong-luu-but'], [/Sao/, '12-trong-sao'], [/Ảnh/, '13-trong-anh']]) { await p.getByRole('tab', { name: tab }).click(); await p.waitForTimeout(300); await p.screenshot({ path: `${out}/${file}.png` }) }
  }),
  run('phone2', async p => {
    await p.locator('[data-mock-bar]').getByRole('button', { name: 'Trang của người có sinh nhật' }).click(); await p.getByRole('heading', { name: 'Lê Thu Bình' }).waitFor()
    await p.getByRole('tab', { name: /Lưu bút/ }).click(); await p.waitForTimeout(400); await p.screenshot({ path: `${out}/14-dt-luu-but.png` }); console.log('phone notes overflow', await over(p))
    await p.getByRole('tab', { name: /Sao/ }).click(); await p.waitForTimeout(400); await p.screenshot({ path: `${out}/15-dt-sao.png` }); console.log('phone stars overflow', await over(p))
  }, { width: 390, height: 844 }),
  run('phone', async p => {
    await p.locator('[data-mock-bar]').getByRole('button', { name: 'Trang của người có sinh nhật' }).click(); await p.getByTestId('wall-birthday').waitFor(); await p.waitForTimeout(600)
    console.log('phone overflow', await over(p)); await p.screenshot({ path: `${out}/6-dien-thoai.png` }); await p.getByRole('tab', { name: 'Ảnh' }).click(); await p.waitForTimeout(400); await p.screenshot({ path: `${out}/7-dien-thoai-anh.png` }); await p.getByRole('tab', { name: /Dòng thời gian/ }).click(); await p.mouse.wheel(0, 900); await p.waitForTimeout(500); await p.screenshot({ path: `${out}/8-dien-thoai-cuon.png` }); await p.evaluate(() => scrollTo(0, 0)); await p.waitForTimeout(300)
    await p.getByRole('button', { name: 'Phạm Quốc Cường' }).first().click(); await p.getByRole('heading', { name: 'Phạm Quốc Cường' }).waitFor(); console.log('name in post -> wall OK, overflow', await over(p))
  }, { width: 390, height: 844 }),
])
await b.close()
