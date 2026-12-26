import type { App } from '@mrerp/core'
import { views as more } from './more.js'
import { PREFIX, views } from './views.js'

export function register(app: App): void {
  for (const [path, view] of [...views, ...more]) app.mount(`${PREFIX}${path}`, view)
}
