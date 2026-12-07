// Port of documents_domain/urls.py, included by config/urls.py at "api/v1/documents/".
// audience-options/, then include(router.urls) (API root, documents, folders), then files/<uuid>/download/.
// Not ported: the router's format-suffix variants (documents.json, …), see TODO-PORT.md.
import type { App } from '@mrerp/core'
import { DocumentAudienceOptionsView, DocumentFileDownloadView, DocumentFolderViewSet, DocumentViewSet, DocumentsRoot } from './views.js'

export const PREFIX = '/api/v1/documents/'

export function register(app: App): void {
  app.mount(`${PREFIX}audience-options/`, DocumentAudienceOptionsView)
  // path("", include(router.urls))
  app.mount(PREFIX, DocumentsRoot)
  app.mount(`${PREFIX}documents/`, DocumentViewSet.list)
  app.mount(`${PREFIX}documents/<pk>/`, DocumentViewSet.detail)
  app.mount(`${PREFIX}documents/<pk>/archive/`, DocumentViewSet.archive)
  app.mount(`${PREFIX}documents/<pk>/restore/`, DocumentViewSet.restore)
  app.mount(`${PREFIX}documents/<pk>/versions/`, DocumentViewSet.versions)
  app.mount(`${PREFIX}folders/`, DocumentFolderViewSet.list)
  app.mount(`${PREFIX}folders/<pk>/`, DocumentFolderViewSet.detail)
  app.mount(`${PREFIX}files/<uuid:file_uuid>/download/`, DocumentFileDownloadView)
}

export const urlpatterns = [register]
