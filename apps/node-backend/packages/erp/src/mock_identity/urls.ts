// Port of mock_identity/urls.py, included by config/urls.py at "api/v1/auth/".
import type { App } from '@mrerp/core'
import { ViewAsOptionsView, ViewAsView } from '../identity_domain/view_as.js'
import { AuthorizeView } from '../identity_domain/sso.js'
import type { ErpSettings } from '../config/settings.js'
import { DebugSwitchView, GatedDebugSwitchView, LoginView, LogoutView, SessionView } from './views.js'

export const PREFIX = '/api/v1/auth/'

/**
 * s: the process settings, when known while building the URL map (config/urls.ts passes them). Without them the
 * debug switch URL is always mounted and refuses with Django's 404 page whenever urls.py would not have added it.
 */
export function register(app: App, s?: Pick<ErpSettings, 'APP_ENV' | 'MOCK_IDENTITY_ENABLED' | 'IDENTITY_MODE'>): void {
  app.mount(PREFIX + 'session/', SessionView)
  app.mount(PREFIX + 'login/', LoginView)
  app.mount(PREFIX + 'logout/', LogoutView)
  app.mount(PREFIX + 'sso/authorize/', AuthorizeView)
  app.mount(PREFIX + 'view-as/', ViewAsView)
  app.mount(PREFIX + 'view-as/options/', ViewAsOptionsView)
  if (!s) app.mount(PREFIX + 'debug/switch/', GatedDebugSwitchView)
  else if (['development', 'test'].includes(s.APP_ENV) && s.MOCK_IDENTITY_ENABLED && s.IDENTITY_MODE === 'mock') {
    app.mount(PREFIX + 'debug/switch/', DebugSwitchView)
  }
}
