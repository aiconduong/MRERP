// ADR-0152: "Tài liệu" copied from work.mrecom.vn, mounted at /api/v1/docs/.
import type { App } from '@mrerp/core'
import { PREFIX, views } from './views.js'

export function register(app: App): void {
  for (const [path, view] of views) app.mount(`${PREFIX}${path}`, view)
}
