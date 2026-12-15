// ADR-0146: Ghi chú chép từ work.mrecom.vn, mounted at /api/v1/notes/.
import type { App } from '@mrerp/core'
import { PREFIX, views } from './views.js'

export function register(app: App): void {
  for (const [path, view] of views) app.mount(`${PREFIX}${path}`, view)
}
