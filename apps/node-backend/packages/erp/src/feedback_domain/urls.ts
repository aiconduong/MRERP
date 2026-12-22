// ADR-0176: Góp ý & Báo lỗi, mounted at /api/v1/feedback/.
import type { App } from '@mrerp/core'
import { PREFIX, views } from './views.js'

export function register(app: App): void {
  for (const [path, view] of views) app.mount(`${PREFIX}${path}`, view)
}
