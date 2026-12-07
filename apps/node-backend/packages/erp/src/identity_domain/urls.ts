// Port of identity_domain/urls.py, included by config/urls.py at "api/v1/auth/oidc/".
import type { App } from '@mrerp/core'
import { BackchannelView, CallbackView, PasswordView, ProviderLogoutView, StartView } from './views.js'

export const PREFIX = '/api/v1/auth/oidc/'

export function register(app: App): void {
  app.mount(PREFIX + 'start/', StartView)
  app.mount(PREFIX + 'callback/', CallbackView)
  app.mount(PREFIX + 'password/', PasswordView)
  app.mount(PREFIX + 'backchannel-logout/', BackchannelView)
  app.mount(PREFIX + 'logout/', ProviderLogoutView)
}
