import type { App } from '@mrerp/core'
import { fade } from './fade.js'
import { views as more } from './more.js'
import { PREFIX, views } from './views.js'

export function register(app: App): void {
  for (const [path, view] of [...views, ...more, ...fade]) app.mount(`${PREFIX}${path}`, view)
}
