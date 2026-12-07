// crm_domain/pos_views.py — ADR-0111: "Khóa POS" in the LadiPage tile (Cấu hình kết nối → Doanh số). Leader of the
// Team or CEO only.
//
// Never returns the key (4 last characters only) nor a customer name; preview phones are masked.
// URL (crm_domain/urls.py): webcake/manage/pos/ -> PosView (ADR-0111).
import { createHash, randomUUID } from 'node:crypto'
import { type Ctx, type Errors, MSG, atomic, boolField, charField, currentDb, defineView, now, respond, uuidField, validationError } from '@mrerp/core'
import { drfJsonDateTime, tsKey } from '../../../core/src/extra/crm-facebook-helpers.js'
import { pyIsoformat } from '../../../core/src/extra/crm-sales-py.js'
import { isDict, pyStr, pyStrip } from '../../../core/src/extra/crm-webcake-a-py.js'
import { create, get_or_create, save } from './models.js'
import * as pos_client from './pos_client.js'
import { BACK, day_start, shift } from './pos_sync.js'

export async function allowed(ctx: Ctx, team: unknown, write = true): Promise<void> {
  const { require_connections } = await import('./webcake_manage.js')
  const { require_team } = await import('./webcake_teams.js')
  await require_connections(ctx.auth)
  await (require_team as any)(ctx.auth, team, write)
}

export async function status(team: string): Promise<Record<string, any>> {
  const db = currentDb()
  const connection = (await db.query('SELECT * FROM crm_domain_posconnection WHERE team_uuid = $1', [team])).rows[0] ?? null
  const keys = (await db.query('SELECT * FROM crm_domain_poskey WHERE team_uuid = $1 ORDER BY created_at, uuid', [team])).rows
  const hints = new Map<string, string>(keys.map(k => [k.uuid, k.key_hint]))
  const shops: Record<string, any>[] = []
  for (const shop of (await db.query('SELECT * FROM crm_domain_posshop WHERE team_uuid = $1 ORDER BY name, shop_id', [team])).rows) {
    shops.push({
      shop_id: shop.shop_id, name: shop.name, currency: shop.currency, enabled: shop.enabled,
      key_id: shop.key_id ? String(shop.key_id) : '', key_hint: hints.get(shop.key_id) ?? '',
      state: !shop.enabled ? 'off' : shop.last_error ? 'error' : shop.last_ok_at ? 'ok' : 'waiting',
      last_error: shop.last_error, last_ok_at: drfJsonDateTime(shop.last_ok_at),
    })
  }
  const others = (await db.query<{ shop_id: string }>(
    'SELECT shop_id FROM crm_domain_posshop WHERE team_uuid IS NOT NULL AND NOT (team_uuid = $1 AND team_uuid IS NOT NULL)', [team])).rows.map(r => r.shop_id)
  const own = new Set(shops.map(s => s.shop_id))
  const seen = new Set<string>()
  for (const k of keys) for (const shop of (k.shops_seen || [])) seen.add(String(shop))
  const available = seen.size
    ? (await db.query<{ shop_id: string; name: string }>(
      'SELECT shop_id, name FROM crm_domain_posshop WHERE shop_id = ANY($1::varchar[]) AND team_uuid IS NULL ORDER BY name', [[...seen]])).rows
      .map(s => ({ shop_id: s.shop_id, name: s.name }))
    : []
  const configured: boolean[] = []
  for (const k of keys) configured.push(Boolean(await pos_client.read_key(k.uuid)))
  const listing = (k: any) => Boolean(k.key_revision && k.shops_revision !== k.key_revision)
  let confirmed: string | null = null
  for (const k of keys) if (k.counts_from && (confirmed === null || tsKey(k.counts_from) < tsKey(confirmed))) confirmed = k.counts_from
  return {
    keys: keys.map((k, i) => ({
      id: String(k.uuid), key_hint: k.key_hint, listing: listing(k), error: k.last_error, configured: configured[i],
      counts_from: drfJsonDateTime(k.counts_from), shops: shops.filter(s => s.key_id === String(k.uuid)).length,
    })),
    configured: configured.some(Boolean), key_hint: keys.length ? keys[0].key_hint : '',
    only_ladipage: connection ? connection.only_ladipage : true,
    field_map: connection ? connection.field_map : {}, note_fields: connection ? connection.note_fields : [],
    confirmed_at: drfJsonDateTime(confirmed),
    preview: connection ? connection.preview : [],
    shops, taken_shops: others, available_shops: available.filter(s => !own.has(s.shop_id)),
    listing: keys.some(listing),
    key_error: keys.find(k => k.last_error)?.last_error ?? '',
    errors: shops.filter(s => s.state === 'error').length,
  }
}

export const MAX_KEYS = 10

const pyTypeName = (v: unknown) => v === null || v === undefined ? 'NoneType' : Array.isArray(v) ? 'list' : typeof v === 'string' ? 'str'
  : typeof v === 'boolean' ? 'bool' : typeof v === 'number' ? (Number.isInteger(v) ? 'int' : 'float') : 'dict'
const fmt = (key: string, vars: Record<string, unknown>) => MSG[key].replace(/\{(\w+)\}/g, (_, k) => String(vars[k]))

/** Serializer.to_internal_value on a non-dict body. */
function requireDict(data: unknown): Record<string, any> {
  if (isDict(data)) return data
  throw validationError({ non_field_errors: [fmt('Serializer.invalid', { datatype: pyTypeName(data) })] })
}

/** KeyInput */
function keyInput(data: unknown): { team_uuid: string; key: string; key_id?: string } {
  const d = requireDict(data)
  const errors: Errors = {}
  const team_uuid = uuidField(d, 'team_uuid', errors)
  const key = charField(d, 'key', errors, { maxLength: 200 })
  const key_id = uuidField(d, 'key_id', errors, { required: false }) // replace this key; without it a new key is added
  if (Object.keys(errors).length) throw validationError(errors)
  const out: { team_uuid: string; key: string; key_id?: string } = { team_uuid: team_uuid!, key: key! }
  if (key_id !== undefined) out.key_id = key_id!
  return out
}

/** ShopInput (many=True) */
function shopsInput(d: Record<string, any>, errors: Errors): { shop_id: string; enabled: boolean }[] | undefined {
  if (!Object.prototype.hasOwnProperty.call(d, 'shops')) return undefined
  const value = d.shops
  if (value === null) { errors.shops = [MSG['ListSerializer.null']]; return undefined }
  if (typeof value === 'string' || !Array.isArray(value)) {
    errors.shops = { non_field_errors: [fmt('ListSerializer.not_a_list', { input_type: pyTypeName(value) })] }
    return undefined
  }
  const out: { shop_id: string; enabled: boolean }[] = []
  const itemErrors: unknown[] = []
  for (const item of value) {
    if (!isDict(item)) {
      itemErrors.push({ non_field_errors: [fmt('Serializer.invalid', { datatype: pyTypeName(item) })] })
      continue
    }
    const e: Errors = {}
    const shop_id = charField(item, 'shop_id', e)
    if (shop_id !== undefined && shop_id !== null && !/^\p{Nd}{1,20}$/u.test(shop_id)) e.shop_id = [MSG['RegexField.invalid']]
    else if (e.shop_id) e.shop_id = (e.shop_id as string[]).map(m => m === MSG['CharField.blank'] ? MSG['RegexField.blank'] : m === MSG['CharField.invalid'] ? MSG['RegexField.invalid'] : m)
    const enabled = boolField(item, 'enabled', e)
    itemErrors.push(e)
    if (!Object.keys(e).length) out.push({ shop_id: shop_id!, enabled: enabled! })
  }
  if (itemErrors.some(e => Object.keys(e as object).length)) { errors.shops = itemErrors; return undefined }
  return out
}

/** SettingsInput */
function settingsInput(data: unknown): { team_uuid: string; shops?: { shop_id: string; enabled: boolean }[]; field_map?: Record<string, string>; only_ladipage?: boolean } {
  const d = requireDict(data)
  const errors: Errors = {}
  const team_uuid = uuidField(d, 'team_uuid', errors)
  const shops = shopsInput(d, errors)
  let field_map: Record<string, string> | undefined
  if (Object.prototype.hasOwnProperty.call(d, 'field_map')) {
    const value = d.field_map
    if (value === null) errors.field_map = [MSG['DictField.null']]
    else if (!isDict(value)) errors.field_map = [fmt('DictField.not_a_dict', { input_type: pyTypeName(value) })]
    else {
      const childErrors: Errors = {}
      const parsed: Record<string, string> = {}
      for (const [k, v] of Object.entries(value)) {
        const e: Errors = {}
        const s = charField({ v }, 'v', e, { maxLength: 60, allowBlank: true })
        if (e.v) childErrors[k] = e.v
        else parsed[k] = s!
      }
      if (Object.keys(childErrors).length) errors.field_map = childErrors
      else if (Object.keys(parsed).some(k => !['ads', 'product', 'link'].includes(k))) {
        errors.field_map = ['Chỉ chọn được ô mã Ads, sản phẩm, link.']
      } else {
        field_map = Object.fromEntries(Object.entries(parsed).filter(([, v]) => v))
      }
    }
  }
  const only_ladipage = boolField(d, 'only_ladipage', errors, { required: false })
  if (Object.keys(errors).length) throw validationError(errors)
  const out: ReturnType<typeof settingsInput> = { team_uuid: team_uuid! }
  if (shops !== undefined) out.shops = shops
  if (field_map !== undefined) out.field_map = field_map
  if (only_ladipage !== undefined) out.only_ladipage = only_ladipage!
  return out
}

/** Python == on JSON values (dict order ignored). */
function pyEq(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => pyEq(x, b[i]))
  if (isDict(a) || isDict(b)) {
    if (!isDict(a) || !isDict(b)) return false
    const ka = Object.keys(a), kb = Object.keys(b)
    return ka.length === kb.length && ka.every(k => Object.prototype.hasOwnProperty.call(b, k) && pyEq(a[k], b[k]))
  }
  return a === b
}

const NO_STORE = { 'Cache-Control': 'no-store' }
const UUID_RE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i

export const PosView = defineView({
  async get(ctx) {
    const team = ctx.query.team ?? null
    await allowed(ctx, team)
    return respond(200, await status(team!), NO_STORE)
  },

  /** Add a POS account key, or replace one (`key_id`). User 01/12/2026: a Team keeps several keys and none
   * overwrites another. crm-backend never calls POS (no egress): the history worker lists the key's shops within
   * seconds and reads its orders of the last 30 days back. */
  async put(ctx) {
    const s = keyInput(ctx.data)
    const team = s.team_uuid, key = s.key
    await allowed(ctx, team)
    if (!pos_client.KEY.test(key)) throw validationError('Khóa POS không hợp lệ.')
    const revision = createHash('sha256').update(key, 'utf8').digest('hex')
    const moment = now()
    await atomic(async () => {
      const db = currentDb()
      const keys = (await db.query('SELECT * FROM crm_domain_poskey WHERE team_uuid = $1 ORDER BY uuid FOR UPDATE', [team])).rows
      const same = keys.filter(k => k.key_revision === revision && !('key_id' in s && k.uuid === s.key_id))
      if (same.length) throw validationError('Khóa này đã có trong Team.')
      let pos_key: Record<string, any>
      let before: Record<string, any>
      let isNew = false
      if ('key_id' in s) {
        const found = keys.find(k => k.uuid === s.key_id)
        if (!found) throw validationError('Không tìm thấy khóa này trong Team.')
        pos_key = found
        before = { key_hint: pos_key.key_hint }
      } else {
        if (keys.length >= MAX_KEYS) throw validationError(`Mỗi Team tối đa ${MAX_KEYS} khóa POS.`)
        // The first key of a Team is named after the Team (the file of a key saved before 01/12).
        const first = !keys.length && !(await db.query('SELECT 1 FROM crm_domain_poskey WHERE uuid = $1 LIMIT 1', [team])).rows.length
        pos_key = {
          uuid: first ? team : randomUUID(), team_uuid: team, key_hint: '', key_revision: '', key_saved_at: null,
          shops_revision: '', shops_seen: [], counts_from: pyIsoformat(shift(day_start(moment), -BACK)), last_error: '',
        }
        isNew = true
        before = {}
      }
      await pos_client.save_key(pos_key.uuid, key)
      pos_key.key_hint = key.slice(-4)
      pos_key.key_saved_at = moment.toISOString()
      pos_key.key_revision = revision
      pos_key.last_error = ''
      if (isNew) await create('PosKey', pos_key)
      else await save('PosKey', pos_key)
      const [connection] = await get_or_create('PosConnection', { team_uuid: team })
      connection.updated_by = ctx.auth?.employee_uuid ?? null
      await save('PosConnection', connection, { update_fields: ['updated_by', 'updated_at'] })
      // Orders read from POS are written with the Team's receiving key: make sure the Team has one.
      const { team_config } = await import('./pos_orders.js')
      if (await team_config(team) === null) {
        const { ensure_team_receiver } = await import('./webcake_teams.js')
        await ensure_team_receiver(ctx.auth, team)
      }
      await create('Audit', {
        actor_uuid: ctx.auth.employee_uuid, action: Object.keys(before).length ? 'pos.key_changed' : 'pos.key_added',
        kind: 'pos', object_uuid: team, before, after: { key_hint: pos_key.key_hint, key: String(pos_key.uuid) },
      })
    })
    return respond(200, await status(team), NO_STORE)
  },

  /** Remove one key: its shops stop being read (another key of the Team that sees a shop takes it over);
   * orders already counted stay. */
  async delete(ctx) {
    const team = ctx.query.team ?? null, key_id = ctx.query.key_id ?? null
    await allowed(ctx, team)
    await atomic(async () => {
      const db = currentDb()
      if (key_id !== null && !UUID_RE.test(pyStrip(key_id).replace(/^urn:uuid:/i, '').replace(/^\{(.*)\}$/, '$1'))) {
        throw new Error(`“${key_id}” is not a valid UUID.`) // django.core.exceptions.ValidationError: a server error
      }
      const pos_key = key_id === null ? null : (await db.query(
        'SELECT * FROM crm_domain_poskey WHERE team_uuid = $1 AND uuid = $2::uuid ORDER BY uuid LIMIT 1 FOR UPDATE',
        [team, pyStrip(key_id).replace(/^urn:uuid:/i, '').replace(/^\{(.*)\}$/, '$1')])).rows[0]
      if (!pos_key) throw validationError('Không tìm thấy khóa này trong Team.')
      const hint = pos_key.key_hint
      await pos_client.delete_key(pos_key.uuid)
      // on_delete=SET_NULL: its shops keep their Team, without a key until another key takes them over
      await db.query('UPDATE crm_domain_posshop SET key_id = NULL WHERE key_id = $1', [pos_key.uuid])
      await db.query('DELETE FROM crm_domain_poskey WHERE uuid = $1', [pos_key.uuid])
      await db.query("UPDATE crm_domain_poskey SET shops_revision = '' WHERE team_uuid = $1", [team]) // list again: adopt the orphan shops
      await create('Audit', {
        actor_uuid: ctx.auth.employee_uuid, action: 'pos.key_removed', kind: 'pos',
        object_uuid: team, before: { key_hint: hint, key: pyStr(key_id) },
      })
    })
    return respond(200, await status(team!), NO_STORE)
  },

  /** Shops used by the Team (a shop turned on counts from today; older orders never count). */
  async patch(ctx) {
    const s = settingsInput(ctx.data)
    const team = s.team_uuid
    await allowed(ctx, team)
    const refused = await atomic(async () => {
      const db = currentDb()
      const connection = (await db.query('SELECT * FROM crm_domain_posconnection WHERE team_uuid = $1 FOR UPDATE', [team])).rows[0]
      if (!connection || !(await db.query('SELECT 1 FROM crm_domain_poskey WHERE team_uuid = $1 LIMIT 1', [team])).rows.length) {
        throw validationError('Dán khóa POS trước.')
      }
      const changed: string[] = []
      for (const item of s.shops ?? []) {
        const shop = (await db.query('SELECT * FROM crm_domain_posshop WHERE shop_id = $1 FOR UPDATE', [item.shop_id])).rows[0]
        if (!shop) throw validationError('Shop không có trong danh sách khóa đọc được.')
        if (shop.team_uuid && String(shop.team_uuid) !== team) {
          return respond(409, { detail: 'Shop này đã thuộc Team khác.' }) // the transaction still commits (no exception)
        }
        shop.team_uuid = item.enabled ? team : null
        shop.enabled = item.enabled
        if (item.enabled && (shop.key_id === null || !(await db.query(
          'SELECT 1 FROM crm_domain_poskey WHERE uuid = $1 AND team_uuid = $2 LIMIT 1', [shop.key_id, team])).rows.length)) {
          // The Team's first key that reads this shop (user 01/12: several keys per Team).
          const teamKeys = (await db.query('SELECT uuid, shops_seen FROM crm_domain_poskey WHERE team_uuid = $1 ORDER BY created_at, uuid', [team])).rows
          shop.key_id = teamKeys.find(k => (k.shops_seen || []).includes(shop.shop_id))?.uuid ?? null
        }
        await save('PosShop', shop)
        changed.push(shop.shop_id)
      }
      let reset = false
      if (s.field_map !== undefined && !pyEq(s.field_map, connection.field_map)) {
        connection.field_map = s.field_map
        reset = true
      }
      if (s.only_ladipage !== undefined && s.only_ladipage !== connection.only_ladipage) {
        connection.only_ladipage = s.only_ladipage
        reset = true
      }
      if (reset) connection.preview = [] // pages are read again with the new fields
      if (!connection.confirmed_at && (s.shops ?? []).some(i => i.enabled)) {
        connection.confirmed_at = now().toISOString() // counting starts the day a shop is used (user 28/11: one step)
      }
      connection.updated_by = ctx.auth?.employee_uuid ?? null
      await save('PosConnection', connection)
      await create('Audit', {
        actor_uuid: ctx.auth.employee_uuid, action: 'pos.settings', kind: 'pos', object_uuid: team,
        after: { shops: changed, field_map: connection.field_map, only_ladipage: connection.only_ladipage },
      })
      return null
    })
    if (refused) return refused
    return respond(200, await status(team), NO_STORE)
  },
})
