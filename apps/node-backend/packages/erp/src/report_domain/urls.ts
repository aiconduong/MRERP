// ADR-0172: Báo cáo ngày / tuần / tháng, mounted at /api/v1/reports/.
import type { App } from '@mrerp/core'
import { PREFIX, views } from './views.js'

export function register(app: App): void {
  for (const [path, view] of views) app.mount(`${PREFIX}${path}`, view)
}
