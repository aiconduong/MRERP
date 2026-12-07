// Port of recruitment_domain/public_urls.py, included by config/urls.py at "api/v1/public/recruitment/":
// DefaultRouter("openings", PublicOpeningViewSet, lookup_field="slug") -> list, detail, the "applications" action and
// the router API root (which keeps DRF's default authentication and IsAuthenticated permission).
// Not ported: the router's format-suffix variants (openings.json, ...).
import { type App, defineView } from '@mrerp/core'
import { PublicOpeningViews } from './public.js'

export const PREFIX = '/api/v1/public/recruitment/'

export const PublicAPIRootView = defineView({
  get(ctx) {
    const base = `${ctx.secure ? 'https' : 'http'}://${ctx.host}${PREFIX}`
    return { openings: `${base}openings/` }
  },
})

export function register(app: App): void {
  app.mount(PREFIX, PublicAPIRootView)
  app.mount(PREFIX + 'openings/', PublicOpeningViews.list)
  app.mount(PREFIX + 'openings/<slug>/', PublicOpeningViews.detail)
  app.mount(PREFIX + 'openings/<slug>/applications/', PublicOpeningViews.applications)
}

export const urlpatterns = [register]
