// crm_domain/sales_fx.py: scoped report conversion settings. Native orders and Facebook costs are immutable here.
import { type Ctx, apiError, atomic, defineView, permissionDenied, respond, validationError } from '@mrerp/core'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { createAudit, writeLock } from '../../../core/src/extra/crm-facebook-helpers.js'
import { isDict } from '../../../core/src/extra/crm-sales-py.js'
import { selected_unit } from './ads_units.js'
import { FOREIGN } from './currencies.js'
import { bounds } from './current_month.js'
import { allowed_team } from './campaigns.js'
import { get_or_create, save } from './models.js'
import { record_publication } from './report_publication.js'
import { money, rate_config, team_currencies } from './sales_amount.js'

export const FX_DAY = 5 // User-confirmed 18/11/2026: CEO/accountant set the rate on the 5th only.

export function system_admin(ctx: any): boolean {
  // The ERP bridge sends the system administrator (superuser) claim as mkt_sales_gross.
  return ctx?.mkt_sales_gross === true
}

/** Admin: any day, any month. CEO/accountant: day 5 (Vietnam time), current month only. */
export function can_edit_fx(ctx: any, month: string, at: Date | null = null): boolean {
  if (system_admin(ctx)) return true
  if (!['ceo', 'accountant'].includes(ctx?.role)) return false
  const [first, today] = bounds(at)
  return Number(today.slice(8, 10)) === FX_DAY && month === first.slice(0, 7)
}

/** class RateConflict(APIException): 409 */
export const RateConflict = (detail = 'Tỷ giá đã đổi. Tải lại trước khi lưu.') => apiError(409, detail, 'error')

const MONTH = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/

/** SalesExchangeRateView.scope */
async function scope(ctx: Ctx, data: Record<string, any>): Promise<[string, string, string]> {
  const team = await allowed_team(ctx.auth, data.team)
  const month = data.month === undefined ? '' : data.month
  if (typeof month !== 'string' || !MONTH.test(month)) throw validationError('Tháng không hợp lệ.')
  // User 20/11/2026: Trend GG and Trend FB each have their own box.
  const unit = await selected_unit(ctx.auth, team, data.unit)
  return [team, month, unit]
}

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v)
const eqMoney = (a: PyDecimal | null, b: PyDecimal | null) => (a === null || b === null ? a === b : a.eq(b))
const RANGE_MAX = PyDecimal.of('100000000'), STEP = '.0001'
const fourPlaces = (v: PyDecimal) => v.eq(v.quantize(STEP))

async function get(ctx: Ctx) {
  const [team, month, unit] = await scope(ctx, ctx.query)
  return respond(200, { ...await rate_config(team, month, unit), currencies: await team_currencies(team), can_edit: can_edit_fx(ctx.auth, month) },
    { 'Cache-Control': 'private, no-store' })
}

async function put(ctx: Ctx) {
  // Reuse the existing company financial-management roles; no Ads/Leader write access.
  if (!['ceo', 'accountant'].includes(ctx.auth?.role) && !system_admin(ctx.auth)) throw permissionDenied()
  const data = ctx.data
  const keys = new Set(['team', 'month', 'version', 'unit', 'rate', 'usd_rate', 'rates'])
  if (!isDict(data) || !['team', 'month', 'version'].every(k => k in data) || !Object.keys(data).every(k => keys.has(k))
      || !['rate', 'usd_rate', 'rates'].some(k => k in data)) {
    throw validationError('Dữ liệu không hợp lệ.')
  }
  // ADR-0108: one box per currency the Team uses (MYR, THB…); PHP and USD keep their own fields.
  const others: Record<string, string> = {}
  if ('rates' in data) {
    const foreign = new Set<string>(FOREIGN as readonly string[])
    if (!isDict(data.rates) || !Object.keys(data.rates).length || Object.keys(data.rates).some(c => !foreign.has(c) || c === 'PHP' || c === 'USD')) {
      throw validationError('Tiền tệ không hợp lệ.')
    }
    for (const [currency, value] of Object.entries(data.rates)) {
      const amount = money(value)
      if (amount === null || !(amount.gt('0') && amount.lt(RANGE_MAX)) || !fourPlaces(amount)) {
        throw validationError(`Tỷ giá ${currency} phải lớn hơn 0, tối đa 4 số thập phân.`)
      }
      others[currency] = amount.toFixedPy()
    }
  }
  const [team, month, unit] = await scope(ctx, data)
  if (!can_edit_fx(ctx.auth, month)) throw permissionDenied('Tỷ giá chỉ sửa được vào ngày 05 của tháng đó.')
  const rate = 'rate' in data ? money(data.rate) : null
  if ('rate' in data && (rate === null || !(rate.gt('0') && rate.lt(RANGE_MAX)) || !fourPlaces(rate))) {
    throw validationError('Tỷ giá phải lớn hơn 0, tối đa 4 số thập phân.')
  }
  // User 20/11/2026: the GG unit's USD/VND box converts Google costs (accounts bill in USD).
  const usd = 'usd_rate' in data ? money(data.usd_rate) : null
  if ('usd_rate' in data && (usd === null || !(usd.ge('1000') && usd.le('100000')) || !fourPlaces(usd))) {
    throw validationError('Tỷ giá USD từ 1.000 đến 100.000.')
  }
  if (!isInt(data.version) || data.version < 0) throw validationError('Phiên bản không hợp lệ.')
  const out = await atomic(async () => {
    await writeLock()
    const before = await rate_config(team, month, unit)
    if (data.version !== before.version) throw RateConflict()
    const same_rate = rate === null || eqMoney(rate, money(before.rate))
    const same_usd = usd === null || (eqMoney(usd, money(before.usd_rate)) && !before.usd_default && !before.usd_carried_from)
    const same_others = Object.entries(others).every(([c, v]) =>
      before.rates[c] !== null && before.rates[c] !== undefined && eqMoney(money(before.rates[c]), money(v)))
    if (same_rate && same_usd && same_others && before.version) return { ...before, can_edit: true }
    // A new row starts from the box values already shown, so saving one box never changes the other.
    const [row] = await get_or_create('SalesExchangeRate', { team_uuid: team, unit, month },
      { defaults: { rate: money(before.rate)?.toString() } })
    if (rate !== null) row.rate = rate.toString()
    if (usd !== null) row.usd_rate = usd.toString()
    if (Object.keys(others).length) row.rates = { ...(isDict(row.rates) ? row.rates : {}), ...others }
    row.version += 1
    await save('SalesExchangeRate', row)
    const after = await rate_config(team, month, unit)
    await createAudit({ actor_uuid: ctx.auth.employee_uuid, action: 'sales_fx.update', kind: 'sales_fx', object_uuid: team, before, after })
    await record_publication('sales_fx', `${team}:${unit}:${month}:${row.version}`, month + '-01', month + '-01')
    return { ...after, can_edit: true }
  })
  return respond(200, out)
}

/** class SalesExchangeRateView(APIView) */
export const SalesExchangeRateView = defineView({ get, put })
