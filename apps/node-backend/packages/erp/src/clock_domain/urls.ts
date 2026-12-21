// ADR-0154: Chấm công + Duyệt chấm công (work.mrecom.vn), mounted at /api/v1/attendance-clock/.
import type { App } from '@mrerp/core'
import { PREFIX, views } from './views.js'

export function register(app: App): void {
  for (const [path, view] of views) app.mount(`${PREFIX}${path}`, view)
}
