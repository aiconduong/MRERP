// ADR-0183: Bảng lương tháng, mounted at /api/v1/payroll/.
import type { App } from '@mrerp/core'
import { PREFIX, views } from './views.js'

export function register(app: App): void {
  for (const [path, view] of views) app.mount(`${PREFIX}${path}`, view)
}
