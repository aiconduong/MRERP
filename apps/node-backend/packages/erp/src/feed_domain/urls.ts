// Port of feed_domain/urls.py, included by config/urls.py at "api/v1/feed/".
// DefaultRouter("posts", PostViewSet): API root, list, detail and the @action routes.
// Not ported: the router's format-suffix variants (posts.json, …), see TODO-PORT.md.
import type { App } from '@mrerp/core'
import {
  APIRootView, AttachmentDownloadView, AudienceOptionsView, CommentDetailView, CommentReactionView, FeedHighlightsView, PostViewSet, WallView,
} from './views.js'

const P = '/api/v1/feed/'

export function register(app: App): void {
  // *router.urls
  app.mount(P, APIRootView)
  app.mount(`${P}posts/`, PostViewSet.list)
  app.mount(`${P}posts/<pk>/`, PostViewSet.detail)
  app.mount(`${P}posts/<pk>/comments/`, PostViewSet.comments)
  app.mount(`${P}posts/<pk>/pin/`, PostViewSet.pin)
  app.mount(`${P}posts/<pk>/reaction/`, PostViewSet.reaction)
  app.mount(`${P}posts/<pk>/share/`, PostViewSet.share)
  app.mount(`${P}comments/<uuid:comment_uuid>/`, CommentDetailView)
  app.mount(`${P}comments/<uuid:comment_uuid>/reaction/`, CommentReactionView)
  app.mount(`${P}attachments/<uuid:attachment_uuid>/download/`, AttachmentDownloadView)
  app.mount(`${P}audience-options/`, AudienceOptionsView)
  app.mount(`${P}highlights/`, FeedHighlightsView)
  // ADR-0195: a person's wall, by uuid or staff code.
  app.mount(`${P}walls/<who>/`, WallView)
}

export const urlpatterns = [register]
