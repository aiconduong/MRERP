// ADR-0145: Calendar copied from work.mrecom.vn (routes/calendar.js), mounted at api/v1/calendar/.
import type { App } from '@mrerp/core'
import { PREFIX, views as v } from './views.js'

export { runCalendarReminders } from './store.js'

export function register(app: App): void {
  app.view(`${PREFIX}types/`, { get: v.typesList, post: v.typesCreate })
  app.view(`${PREFIX}types/<uuid:id>/`, { put: v.typesUpdate, delete: v.typesDelete })
  app.view(`${PREFIX}people/`, { get: v.people })
  app.view(`${PREFIX}events/`, { get: v.eventsList, post: v.eventsCreate })
  app.view(`${PREFIX}events/<uuid:id>/`, { get: v.eventsRetrieve, put: v.eventsUpdate, delete: v.eventsDelete })
  app.view(`${PREFIX}events/<uuid:id>/respond/`, { post: v.eventsRespond })
  app.view(`${PREFIX}events/<uuid:id>/attachments/`, { post: v.eventsAttach })
  app.view(`${PREFIX}attachments/<uuid:id>/download/`, { get: v.attachmentDownload })
}
