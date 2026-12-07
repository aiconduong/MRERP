// Port of recruitment_domain/urls.py, included by config/urls.py at "api/v1/recruitment/":
// options/, jd-preview/<uuid>/, the DefaultRouter (requests, openings, applications + API root) and the attachment
// download. Router routes: list, detail (when the viewset has retrieve/partial_update), then the @action routes.
// OpeningViewSet has no retrieve, so "openings/<pk>/" is not routed. Not ported: format-suffix variants (requests.json, ...).
import type { App } from '@mrerp/core'
import {
  APIRootView, ApplicationViewSet, CandidateAttachmentDownloadView, HiringRequestViewSet, JDPreviewMetadataView, OpeningViewSet,
  RecruitmentOptionsView,
} from './views.js'

export const PREFIX = '/api/v1/recruitment/'

export function register(app: App): void {
  app.mount(PREFIX + 'options/', RecruitmentOptionsView)
  app.mount(PREFIX + 'jd-preview/<uuid:document_id>/', JDPreviewMetadataView)
  // include(router.urls)
  app.mount(PREFIX + 'requests/', HiringRequestViewSet.list)
  app.mount(PREFIX + 'requests/<pk>/', HiringRequestViewSet.detail)
  app.mount(PREFIX + 'requests/<pk>/review/', HiringRequestViewSet.review)
  app.mount(PREFIX + 'requests/<pk>/submit/', HiringRequestViewSet.submit)
  app.mount(PREFIX + 'openings/', OpeningViewSet.list)
  app.mount(PREFIX + 'openings/<pk>/close/', OpeningViewSet.close)
  app.mount(PREFIX + 'openings/<pk>/renew/', OpeningViewSet.renew)
  app.mount(PREFIX + 'applications/', ApplicationViewSet.list)
  app.mount(PREFIX + 'applications/<pk>/', ApplicationViewSet.detail)
  app.mount(PREFIX + 'applications/<pk>/attachments/', ApplicationViewSet.attachments)
  app.mount(PREFIX + 'applications/<pk>/convert-to-employee/', ApplicationViewSet.convert_to_employee)
  app.mount(PREFIX + 'applications/<pk>/interview/', ApplicationViewSet.interview)
  app.mount(PREFIX + 'applications/<pk>/transition/', ApplicationViewSet.transition)
  app.mount(PREFIX, APIRootView)
  app.mount(PREFIX + 'attachments/<uuid:attachment_uuid>/download/', CandidateAttachmentDownloadView)
}

export const urlpatterns = [register]
