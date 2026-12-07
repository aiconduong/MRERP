// Port of task_domain/urls.py, included by config/urls.py at "api/v1/tasks/".
// DefaultRouter: tasks, goals, recurrences (list, list actions, detail, detail actions) + the API root, then the
// attachment paths. Not ported: the router's format-suffix variants (tasks.json, …), see TODO-PORT.md.
import type { App } from '@mrerp/core'
import { GoalViewSet, RecurrenceViewSet, TaskAttachmentDetailView, TaskAttachmentDownloadView, TaskViewSet, TasksRoot } from './views.js'

export const PREFIX = '/api/v1/tasks/'

export function register(app: App): void {
  // *router.urls
  app.mount(`${PREFIX}tasks/`, TaskViewSet.list)
  app.mount(`${PREFIX}tasks/assignment-options/`, TaskViewSet.assignment_options)
  app.mount(`${PREFIX}tasks/<pk>/`, TaskViewSet.detail)
  app.mount(`${PREFIX}tasks/<pk>/attachments/`, TaskViewSet.attachments)
  app.mount(`${PREFIX}tasks/<pk>/transition/`, TaskViewSet.transition)
  app.mount(`${PREFIX}goals/`, GoalViewSet.list)
  app.mount(`${PREFIX}goals/<pk>/`, GoalViewSet.detail)
  app.mount(`${PREFIX}recurrences/`, RecurrenceViewSet.list)
  app.mount(`${PREFIX}recurrences/<pk>/`, RecurrenceViewSet.detail)
  app.mount(`${PREFIX}recurrences/<pk>/pause/`, RecurrenceViewSet.pause)
  app.mount(`${PREFIX}recurrences/<pk>/resume/`, RecurrenceViewSet.resume)
  app.mount(`${PREFIX}recurrences/<pk>/stop/`, RecurrenceViewSet.stop)
  app.mount(PREFIX, TasksRoot)
  app.mount(`${PREFIX}attachments/<uuid:attachment_uuid>/`, TaskAttachmentDetailView)
  app.mount(`${PREFIX}attachments/<uuid:attachment_uuid>/download/`, TaskAttachmentDownloadView)
}

export const urlpatterns = [register]
