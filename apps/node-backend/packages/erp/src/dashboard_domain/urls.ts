// Port of dashboard_domain/urls.py, included by config/urls.py at "api/v1/dashboard/".
import type { App } from '@mrerp/core'
import { DashboardView, NotificationReadAllView, NotificationReadView } from './views.js'

const P = '/api/v1/dashboard/'

export function register(app: App): void {
  app.mount(P, DashboardView)
  app.mount(`${P}notifications/<uuid:notification_uuid>/read/`, NotificationReadView)
  app.mount(`${P}notifications/read-all/`, NotificationReadAllView)
}

export const urlpatterns = [register]
