import { expect, test } from '@playwright/test'

// User 24/12/2026: a post with one photo showed empty bands left and right of it. The frame must hug the photo.
const now = new Date().toISOString()
const summary = { counts: { like: 0, love: 0, celebrate: 0, support: 0, insightful: 0 }, mine: null }
const shapes = { vuong: [1080, 1080], doc: [1080, 1920], ngang: [1920, 1080], nho: [200, 120] } as const
const svg = (w: number, h: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#8b0d14"/><circle cx="50%" cy="50%" r="20%" fill="#f3c969"/></svg>`
const posts = Object.keys(shapes).map((id) => ({
  uuid: id, author: 'a', author_name: `Ảnh ${id}`, author_code: 'NM', content: 'Chào đón Giáng sinh', company_scope: true, audience_employees: [], audience_employee_names: [],
  audience_teams: [], audience_team_names: [], is_official: false, shared_post: null, comments: [], reaction_summary: summary, deleted_at: null, deletion_mode: '', can_delete: false, created_at: now,
  attachments: [{ uuid: id, original_name: `${id}.png`, content_type: 'image/png', size: 1000, download_url: `/api/v1/feed/attachments/${id}/download/` }],
}))

for (const width of [1440, 375]) test(`one photo fills its frame at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 })
  await page.context().route('**/api/**', (route) => {
    const p = new URL(route.request().url()).pathname
    const shape = shapes[p.match(/attachments\/([^/]+)\//)?.[1] as keyof typeof shapes]
    if (shape) return route.fulfill({ contentType: 'image/svg+xml', body: svg(shape[0], shape[1]) })
    if (p.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: 'hr', employee_uuid: 'me', display_name: 'Hà Linh', capabilities: ['feed_domain.view_post'], product_entitlements: ['mrerp'] } })
    if (p === '/api/v1/feed/posts/') return route.fulfill({ json: { count: posts.length, next: null, previous: null, results: posts } })
    if (p === '/api/v1/feed/highlights/') return route.fulfill({ json: { birthdays: [], newcomers: [] } })
    if (p === '/api/v1/feed/audience-options/') return route.fulfill({ json: { employees: [], teams: [] } })
    return route.fulfill({ json: { count: 0, next: null, previous: null, results: [] } })
  })
  await page.goto('/')
  for (const [id, [w, h]] of Object.entries(shapes)) {
    const photo = page.getByRole('img', { name: `${id}.png` })
    await photo.scrollIntoViewIfNeeded()
    await expect.poll(() => photo.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth)).toBe(w)
    const box = await photo.evaluate((el) => {
      const frame = el.closest('button')!.parentElement!
      const r = el.getBoundingClientRect(), f = frame.getBoundingClientRect(), column = frame.parentElement!.getBoundingClientRect()
      return { w: r.width, h: r.height, fw: f.width, fh: f.height, cw: column.width }
    })
    expect(Math.abs(box.w / box.h - w / h), `${id}: shape kept`).toBeLessThan(0.03)
    expect(box.fw - box.w, `${id}: no side bands`).toBeLessThanOrEqual(3)
    expect(box.fh - box.h, `${id}: no top or bottom bands`).toBeLessThanOrEqual(3)
    expect(box.h).toBeLessThanOrEqual(421)
    expect(box.fw).toBeLessThanOrEqual(box.cw + 1)
  }
  await page.getByRole('article', { name: 'Bài của Ảnh vuong' }).scrollIntoViewIfNeeded()
  await page.screenshot({ path: `test-results/feed-photo-${width}.png` })
})
