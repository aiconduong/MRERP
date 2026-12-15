// ADR-0145: chép từ work.mrecom.vn (Quản lý Task), mounted at /api/v1/taskboard/.
import type { App } from '@mrerp/core'
import { PREFIX, views } from './views.js'

export { runTaskDeadlineReminders } from './views.js'

export function register(app: App): void {
  for (const [path, view] of views) app.mount(`${PREFIX}${path}`, view)
}
