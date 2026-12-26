// User 26/12/2026 ("Sao và đổi thưởng"): gifts the company makes to give with stars, the gift stream every screen shows
// (who gave what to whom, who redeemed what), and the gift a person saves stars for.
import { randomUUID } from 'node:crypto'
import {
  type Errors, atomic, charField, currentDb, defineView, intField, noContent, notFound, now, respond, uuidField, validationError,
} from '@mrerp/core'
import { FileNotFoundError, delete_stored_file, protected_file_response, save_upload } from '../config/file_storage.js'
import { get_actor_employee } from '../people_domain/access.js'
import { py_strip } from '../people_domain/employee_codes.js'
import { audit, isIntegrityError } from '../people_domain/services.js'
import { require_capability } from '../people_domain/views.js'
import { MANAGE_GIFT_CATALOG, VIEW_REWARDS } from './capabilities.js'
import { ensure_mapping } from './serializers.js'
import { FROM_NAME_SQL } from './wallets.js'

const KINDS = ['rose', 'heart', 'box', 'crown', 'rocket']
const PICTURE_TYPES = new Set(['image/png', 'image/webp', 'image/gif'])
const PICTURE_MAX = 300 * 1024, MOST = 30

interface KindRow { uuid: string; name: string; stars: number; kind: string; picture_storage_key: string; picture_content_type: string }
const KindSerializer = (k: KindRow) => ({
  uuid: k.uuid, name: k.name, stars: k.stars, kind: k.kind,
  picture_url: `/api/v1/rewards/gift-kinds/${k.uuid}/picture/?v=${encodeURIComponent(k.picture_storage_key.split('/').pop()!.split('.')[0])}`,
})

/** GET rewards/gift-kinds/: the gifts the company made, by stars. POST (multipart: name, stars, kind, picture): make one. */
export const StarGiftKindsView = defineView({
  async get(request) {
    await get_actor_employee(request.user)
    await require_capability(request.user, VIEW_REWARDS)
    return (await currentDb().query<KindRow>('SELECT * FROM rewards_domain_stargiftkind ORDER BY stars')).rows.map(KindSerializer)
  },
  async post(request) {
    const me = await get_actor_employee(request.user)
    await require_capability(request.user, MANAGE_GIFT_CATALOG)
    const data = ensure_mapping(request.data), errors: Errors = {}
    const name = py_strip(charField(data, 'name', errors, { maxLength: 30 }) ?? '')
    const stars = intField(data, 'stars', errors, { min: 1, max: 100000 })
    const kind = charField(data, 'kind', errors, { maxLength: 8 })
    if (kind && !KINDS.includes(kind)) errors.kind = ['Kiểu chuyển động không hợp lệ.']
    if (!errors.name && !name) errors.name = ['Hãy nhập tên quà.']
    const upload = request.files.find(f => f.field === 'picture')
    if (!upload) errors.picture = ['Hãy chọn hình.']
    if (Object.keys(errors).length) throw validationError(errors as Record<string, unknown>)
    const file = await save_upload(upload!, 'star-gifts', { max_file_size: PICTURE_MAX })
    try {
      if (!PICTURE_TYPES.has(file.content_type)) throw validationError({ picture: 'Chỉ nhận hình PNG, WebP hoặc GIF.' })
      return await atomic(async () => {
        const db = currentDb()
        if (Number((await db.query<{ n: string }>('SELECT COUNT(*) AS n FROM rewards_domain_stargiftkind')).rows[0].n) >= MOST) throw validationError(`Tối đa ${MOST} quà tự tạo.`)
        if ((await db.query('SELECT 1 FROM rewards_domain_stargiftkind WHERE stars = $1', [stars])).rows.length) throw validationError({ stars: `Mốc ${stars} sao đã có quà.` })
        const row = (await db.query<KindRow>(
          `INSERT INTO rewards_domain_stargiftkind (uuid, created_at, name, stars, kind, picture_storage_key, picture_content_type, created_by_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`, [randomUUID(), now(), name, stars, kind, file.storage_key, file.content_type, me.uuid])).rows[0]
        await audit({ actor: request.user, action: 'rewards.star_gift.created', target: { _model: 'StarGiftKind', pk: row.uuid } as any, target_type: 'StarGiftKind', changes: { name, stars, kind } })
        return respond(201, KindSerializer(row))
      })
    } catch (e) {
      await delete_stored_file(file.storage_key)
      if (isIntegrityError(e)) throw validationError({ stars: `Mốc ${stars} sao đã có quà.` })
      throw e
    }
  },
})

/** DELETE rewards/gift-kinds/<uuid>/: gifts already given keep their stars; they show as the gift below this one. */
export const StarGiftKindDetailView = defineView({
  async delete(request) {
    await get_actor_employee(request.user)
    await require_capability(request.user, MANAGE_GIFT_CATALOG)
    const row = await atomic(async () => {
      const gone = (await currentDb().query<KindRow>('DELETE FROM rewards_domain_stargiftkind WHERE uuid = $1 RETURNING *', [request.params.uuid])).rows[0]
      if (!gone) throw notFound()
      await audit({ actor: request.user, action: 'rewards.star_gift.deleted', target: { _model: 'StarGiftKind', pk: gone.uuid } as any, target_type: 'StarGiftKind', changes: { name: gone.name, stars: gone.stars } })
      return gone
    })
    await delete_stored_file(row.picture_storage_key)
    return noContent()
  },
})

export const StarGiftKindPictureView = defineView({
  async get(request) {
    await get_actor_employee(request.user)
    await require_capability(request.user, VIEW_REWARDS)
    const row = (await currentDb().query<KindRow>('SELECT * FROM rewards_domain_stargiftkind WHERE uuid = $1', [request.params.uuid])).rows[0]
    if (!row) throw notFound()
    try { return await protected_file_response(row.picture_storage_key, 'qua', row.picture_content_type) }
    catch (e) { if (e instanceof FileNotFoundError) throw notFound(); throw e }
  },
})

const BACK = 120_000, BIG = 20

/**
 * GET rewards/stream/?after=<ISO time>: gifts given and gifts redeemed after that moment (at most two minutes back), oldest
 * first, for everyone who uses stars. A gift goes out under the name its giver chose ("Ẩn danh" when none); its note only
 * with a big gift, where the whole company sees the person honoured. `mine`: I gave it, got it or redeemed it, so my own
 * screen already showed it.
 */
export const GiftStreamView = defineView({
  async get(request) {
    const me = await get_actor_employee(request.user)
    await require_capability(request.user, VIEW_REWARDS)
    const asked = Date.parse(String(request.query.after ?? '')), floor = Date.now() - BACK
    const after = new Date(Number.isFinite(asked) ? Math.max(asked, floor) : Date.now()).toISOString()
    const db = currentDb()
    const gifts = (await db.query<{ uuid: string; amount: number; message: string; reason: string; created_at: string; from_name: string; to_name: string; to_code: string; sender_id: string; recipient_id: string }>(
      `SELECT g.uuid, g.amount, g.message, g.reason, g.created_at, g.sender_id, g.recipient_id, ${FROM_NAME_SQL} AS from_name,
              COALESCE(NULLIF(r.display_name, ''), r.employee_code) AS to_name, r.employee_code AS to_code
       FROM rewards_domain_stargift g JOIN people_domain_employee s ON s.uuid = g.sender_id JOIN people_domain_employee r ON r.uuid = g.recipient_id
       WHERE g.created_at > $1 ORDER BY g.created_at LIMIT 30`, [after])).rows
    const redeemed = (await db.query<{ uuid: string; cost: number; gift_title: string; created_at: string; employee_id: string; to_name: string; to_code: string }>(
      `SELECT x.uuid, x.cost, x.gift_title, x.created_at, x.employee_id, COALESCE(NULLIF(e.display_name, ''), e.employee_code) AS to_name, e.employee_code AS to_code
       FROM rewards_domain_rewardredemption x JOIN people_domain_employee e ON e.uuid = x.employee_id
       WHERE x.created_at > $1 AND x.status <> 'cancelled' ORDER BY x.created_at LIMIT 30`, [after])).rows
    return [
      ...gifts.map(g => ({
        uuid: g.uuid, kind: 'gift', from_name: g.from_name || 'Ẩn danh', to_name: g.to_name, to_code: g.to_code, amount: Number(g.amount), reason: g.reason,
        note: Number(g.amount) >= BIG ? g.message : '', title: '', at: new Date(g.created_at).toISOString(), mine: g.sender_id === me.uuid || g.recipient_id === me.uuid,
      })),
      ...redeemed.map(x => ({
        uuid: x.uuid, kind: 'redeem', from_name: '', to_name: x.to_name, to_code: x.to_code, amount: Number(x.cost), reason: '', note: '', title: x.gift_title,
        at: new Date(x.created_at).toISOString(), mine: x.employee_id === me.uuid,
      })),
    ].sort((a, b) => a.at.localeCompare(b.at))
  },
})

/** POST rewards/wish/ { gift_uuid | null }: the one gift I save stars for; null drops it. */
export const WishView = defineView({
  async post(request) {
    const me = await get_actor_employee(request.user)
    await require_capability(request.user, VIEW_REWARDS)
    const data = ensure_mapping(request.data), db = currentDb()
    if (data.gift_uuid === null || data.gift_uuid === undefined || data.gift_uuid === '') {
      await db.query('DELETE FROM rewards_domain_wish WHERE employee_id = $1', [me.uuid])
      return { wish: null }
    }
    const errors: Errors = {}
    const gift_uuid = uuidField(data, 'gift_uuid', errors)
    if (Object.keys(errors).length) throw validationError(errors as Record<string, unknown>)
    if (!(await db.query('SELECT 1 FROM rewards_domain_rewardgift WHERE uuid = $1 AND active', [gift_uuid])).rows.length) throw validationError({ gift_uuid: 'Quà không còn mở đổi.' })
    await db.query(
      `INSERT INTO rewards_domain_wish (employee_id, gift_id, updated_at) VALUES ($1, $2, $3)
       ON CONFLICT (employee_id) DO UPDATE SET gift_id = EXCLUDED.gift_id, updated_at = EXCLUDED.updated_at`, [me.uuid, gift_uuid, now()])
    return { wish: gift_uuid }
  },
})
