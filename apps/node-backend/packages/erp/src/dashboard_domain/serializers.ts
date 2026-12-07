// Port of dashboard_domain/serializers.py.
import { drfDateTime } from '@mrerp/core'
import { type Notification, get_kind_display, is_read } from './models.js'

/** NotificationSerializer (fields in Meta.fields order). */
export function NotificationSerializer(n: Notification) {
  return {
    uuid: n.uuid,
    kind: n.kind,
    kind_label: get_kind_display(n),
    title: n.title,
    body: n.body,
    target_type: n.target_type,
    target_uuid: n.target_uuid ?? null,
    is_read: is_read(n),
    read_at: drfDateTime(n.read_at),
    created_at: drfDateTime(n.created_at),
  }
}
NotificationSerializer.many = (rows: Notification[]) => rows.map(NotificationSerializer)

/** DashboardPostSerializer / DashboardSerializer: OpenAPI schema only (the view builds the payload itself). */
export const DashboardPostSerializer = {
  fields: ['uuid', 'author_name', 'content', 'is_official', 'attachment_count', 'created_at'] as const,
}
export const DashboardSerializer = { fields: ['general', 'private'] as const }
