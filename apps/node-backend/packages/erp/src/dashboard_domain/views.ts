// Port of dashboard_domain/views.py.
import { currentDb, defineView, noContent, now, respond } from '@mrerp/core'
import { get_actor_employee } from '../people_domain/access.js'
import { employee_account_state } from '../people_domain/models.js'
import type { Post } from '../feed_domain/models.js'
import { PostCompactSerializer } from '../feed_domain/serializers.js'
import type { Notification } from './models.js'
import { NotificationSerializer } from './serializers.js'

export const GUIDES = [
  { id: 'profile', title: 'Hoàn thiện hồ sơ cá nhân', body: 'Kiểm tra họ tên, ngày sinh và địa chỉ trong Hồ sơ của tôi.', target: 'profile' },
  { id: 'security', title: 'Bảo vệ tài khoản', body: 'Không chia sẻ mật khẩu tạm thời và đổi mật khẩu ngay khi được yêu cầu.', target: 'profile' },
  { id: 'scope', title: 'Chọn đúng phạm vi chia sẻ', body: 'Kiểm tra người hoặc Team nhận trước khi đăng nội dung nội bộ.', target: 'feed' },
]

export const DashboardView = defineView({
  async get(ctx) {
    const actor = await get_actor_employee(ctx.user)
    const db = currentDb()
    const company_posts = (await db.query<Post>(
      'SELECT * FROM feed_domain_post WHERE company_scope = true AND wall_owner_id IS NULL AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 8')).rows
    const notifications = (await db.query<Notification>(
      'SELECT * FROM dashboard_domain_notification WHERE recipient_id = $1 ORDER BY created_at DESC LIMIT 30', [actor.uuid])).rows
    const unread_count = (await db.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM dashboard_domain_notification WHERE recipient_id = $1 AND read_at IS NULL', [actor.uuid])).rows[0].n
    const warnings: Record<string, string>[] = []
    const account_state = await employee_account_state(actor)
    if (account_state && account_state.must_change_password) {
      warnings.push({ id: 'change-password', title: 'Bạn cần đổi mật khẩu', body: 'Mật khẩu hiện tại là mật khẩu tạm thời.', target: 'profile' })
    }
    return {
      general: { guides: GUIDES, company_posts: await PostCompactSerializer.many(company_posts) },
      private: { notifications: NotificationSerializer.many(notifications), unread_count, warnings },
    }
  },
})

export const NotificationReadView = defineView({
  async post(ctx) {
    const actor = await get_actor_employee(ctx.user)
    const db = currentDb()
    const notification = (await db.query<Notification>(
      'SELECT * FROM dashboard_domain_notification WHERE uuid = $1 AND recipient_id = $2', [ctx.params.notification_uuid, actor.uuid])).rows[0]
    if (!notification) return respond(404, { detail: 'Không tìm thấy thông báo trong scope.' })
    if (notification.read_at === null) {
      await db.query('UPDATE dashboard_domain_notification SET read_at = $1 WHERE uuid = $2', [now(), notification.uuid])
    }
    return noContent()
  },
})

export const NotificationReadAllView = defineView({
  async post(ctx) {
    const actor = await get_actor_employee(ctx.user)
    await currentDb().query('UPDATE dashboard_domain_notification SET read_at = $1 WHERE recipient_id = $2 AND read_at IS NULL', [now(), actor.uuid])
    return noContent()
  },
})
