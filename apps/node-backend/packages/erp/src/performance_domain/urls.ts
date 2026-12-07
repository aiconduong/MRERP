// Port of performance_domain/urls.py, included by config/urls.py at "api/v1/performance/".
// milestones/, options/, context/ + DefaultRouter("reviews", ReviewViewSet) (API root, list, kpi-source, detail, actions).
// Not ported: the router's format-suffix variants (reviews.json, …), see TODO-PORT.md.
import type { App } from '@mrerp/core'
import { MilestonesView } from './milestones.js'
import { APIRootView, ReviewContextView, ReviewOptionsView, ReviewViewSet } from './views.js'

const P = '/api/v1/performance/'

export function register(app: App): void {
  app.mount(`${P}milestones/`, MilestonesView)
  app.mount(`${P}options/`, ReviewOptionsView)
  app.mount(`${P}context/`, ReviewContextView)
  // router.urls
  app.mount(P, APIRootView)
  app.mount(`${P}reviews/`, ReviewViewSet.list)
  app.mount(`${P}reviews/kpi-source/`, ReviewViewSet.kpi_source)
  app.mount(`${P}reviews/<pk>/`, ReviewViewSet.detail)
  app.mount(`${P}reviews/<pk>/acknowledge/`, ReviewViewSet.acknowledge)
  app.mount(`${P}reviews/<pk>/finalize/`, ReviewViewSet.finalize)
  app.mount(`${P}reviews/<pk>/reopen/`, ReviewViewSet.reopen)
}

export const urlpatterns = [register]
