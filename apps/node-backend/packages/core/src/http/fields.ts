// DRF serializer field parsing with the exact (Vietnamese-locale) DRF error messages.
// Each helper reads data[name], appends errors[name] on failure and returns the parsed value (or undefined).
// "partial" (PATCH with partial=True) skips missing fields instead of reporting "required".
import { MSG } from './errors.js'
import { formList } from './form.js'

export type Errors = Record<string, unknown>
interface Common { required?: boolean; allowNull?: boolean; partial?: boolean; default?: unknown }

const fmt = (key: string, vars: Record<string, unknown> = {}) => MSG[key].replace(/\{(\w+)\}/g, (_, k) => String(vars[k]))
const push = (errors: Errors, name: string, msg: string) => { (errors[name] as string[] | undefined)?.push(msg) ?? (errors[name] = [msg]) }

function present(data: any, name: string, errors: Errors, kind: string, o: Common): { skip: true; value?: unknown } | { skip: false; value: unknown } {
  const has = data != null && typeof data === 'object' && Object.prototype.hasOwnProperty.call(data, name)
  if (!has) {
    if (o.partial) return { skip: true }
    if ('default' in o) return { skip: true, value: o.default }
    if (o.required ?? true) push(errors, name, fmt(`${kind}.required`))
    return { skip: true }
  }
  const value = data[name]
  if (value === null) {
    if (!o.allowNull) push(errors, name, fmt(`${kind}.null`))
    return { skip: true, value: null }
  }
  return { skip: false, value }
}

const TRUE = new Set(['t', 'T', 'y', 'Y', 'yes', 'Yes', 'YES', 'true', 'True', 'TRUE', 'on', 'On', 'ON', '1', 1, true])
const FALSE = new Set(['f', 'F', 'n', 'N', 'no', 'No', 'NO', 'false', 'False', 'FALSE', 'off', 'Off', 'OFF', '0', 0, 0.0, false])
const NULLS = new Set(['null', 'Null', 'NULL', '', null])

export function boolField(data: any, name: string, errors: Errors, o: Common = {}): boolean | null | undefined {
  const p = present(data, name, errors, 'BooleanField', o)
  if (p.skip) return p.value as any
  if (TRUE.has(p.value as any)) return true
  if (FALSE.has(p.value as any)) return false
  if (o.allowNull && NULLS.has(p.value as any)) return null
  push(errors, name, fmt('BooleanField.invalid'))
}

export function charField(data: any, name: string, errors: Errors, o: Common & { allowBlank?: boolean; maxLength?: number; minLength?: number; trim?: boolean } = {}): string | null | undefined {
  const p = present(data, name, errors, 'CharField', o)
  if (p.skip) return p.value as any
  const v = p.value
  if (typeof v === 'boolean' || (typeof v !== 'string' && typeof v !== 'number')) { push(errors, name, fmt('CharField.invalid')); return }
  let s = String(v)
  if (o.trim ?? true) s = s.trim()
  if (s === '') {
    if (o.allowNull && !o.allowBlank) return null
    if (!o.allowBlank) { push(errors, name, fmt('CharField.blank')); return }
    return ''
  }
  if (o.maxLength !== undefined && s.length > o.maxLength) push(errors, name, fmt('CharField.max_length', { max_length: o.maxLength }))
  if (o.minLength !== undefined && s.length < o.minLength) push(errors, name, fmt('CharField.min_length', { min_length: o.minLength }))
  return s
}

export function intField(data: any, name: string, errors: Errors, o: Common & { min?: number; max?: number } = {}): number | null | undefined {
  const p = present(data, name, errors, 'IntegerField', o)
  if (p.skip) return p.value as any
  const v = p.value
  if (typeof v === 'string' && v.trim() === '' && o.allowNull) return null
  const s = typeof v === 'string' ? v.trim() : v
  const n = typeof s === 'number' ? s : typeof s === 'string' && /^[+-]?\d+(\.0*)?$/.test(s) ? Number(s) : NaN
  if (typeof s === 'boolean' || !Number.isInteger(n)) { push(errors, name, fmt('IntegerField.invalid')); return }
  if (o.max !== undefined && n > o.max) push(errors, name, fmt('IntegerField.max_value', { max_value: o.max }))
  if (o.min !== undefined && n < o.min) push(errors, name, fmt('IntegerField.min_value', { min_value: o.min }))
  return n
}

const UUID_RE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i
export function uuidField(data: any, name: string, errors: Errors, o: Common = {}): string | null | undefined {
  const p = present(data, name, errors, 'UUIDField', o)
  if (p.skip) return p.value as any
  const s = String(p.value).trim().replace(/^urn:uuid:/i, '').replace(/^\{(.*)\}$/, '$1')
  if (!UUID_RE.test(s)) { push(errors, name, fmt('UUIDField.invalid')); return }
  const h = s.replace(/-/g, '').toLowerCase()
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

export function choiceField<T extends string>(data: any, name: string, errors: Errors, choices: readonly T[], o: Common & { allowBlank?: boolean } = {}): T | null | undefined {
  const p = present(data, name, errors, 'ChoiceField', o)
  if (p.skip) return p.value as any
  const s = String(p.value)
  if (s === '' && o.allowBlank) return '' as T
  if (!choices.includes(s as T)) { push(errors, name, fmt('ChoiceField.invalid_choice', { input: s })); return }
  return s as T
}

export function dateField(data: any, name: string, errors: Errors, o: Common = {}): string | null | undefined {
  const p = present(data, name, errors, 'DateField', o)
  if (p.skip) return p.value as any
  const s = String(p.value)
  // DRF: "" becomes None only for HTML form input (Field.get_value); JSON "" is an invalid date.
  if (o.allowNull && s === '' && formList(data, name) !== undefined) return null
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  const ok = m && !Number.isNaN(Date.UTC(+m[1], +m[2] - 1, +m[3])) && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDate() === +m[3]
  if (!ok) { push(errors, name, fmt('DateField.invalid', { format: 'YYYY-MM-DD' })); return }
  return s
}

/** DecimalField: returns the canonical string quantized to decimalPlaces. */
export function decimalField(data: any, name: string, errors: Errors, o: Common & { maxDigits: number; decimalPlaces: number; min?: number; max?: number }): string | null | undefined {
  const p = present(data, name, errors, 'DecimalField', o)
  if (p.skip) return p.value as any
  const s = String(p.value).trim()
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(s)) { push(errors, name, fmt('DecimalField.invalid')); return }
  const neg = s.startsWith('-'), body = s.replace(/^[+-]/, '')
  let [whole, frac = ''] = body.split('.')
  whole = whole.replace(/^0+(?=\d)/, '') || '0'
  const fracTrim = frac.replace(/0+$/, '')
  const digits = (whole === '0' ? 0 : whole.length) + fracTrim.length
  if (digits > o.maxDigits) { push(errors, name, fmt('DecimalField.max_digits', { max_digits: o.maxDigits })); return }
  if (fracTrim.length > o.decimalPlaces) { push(errors, name, fmt('DecimalField.max_decimal_places', { max_decimal_places: o.decimalPlaces })); return }
  if ((whole === '0' ? 0 : whole.length) > o.maxDigits - o.decimalPlaces) { push(errors, name, fmt('DecimalField.max_whole_digits', { max_whole_digits: o.maxDigits - o.decimalPlaces })); return }
  const n = Number(s)
  if (o.max !== undefined && n > o.max) push(errors, name, fmt('DecimalField.max_value', { max_value: o.max }))
  if (o.min !== undefined && n < o.min) push(errors, name, fmt('DecimalField.min_value', { min_value: o.min }))
  const out = o.decimalPlaces ? `${whole}.${fracTrim.padEnd(o.decimalPlaces, '0')}` : whole
  return (neg && Number(out) !== 0 ? '-' : '') + out
}

export function listField<T>(data: any, name: string, errors: Errors, item: (v: unknown, i: number, errs: Errors) => T | undefined, o: Common & { allowEmpty?: boolean } = {}): T[] | null | undefined {
  // DRF ListField.get_value: html (form/multipart) input reads QueryDict.getlist(name).
  const fl = formList(data, name)
  if (fl !== undefined) data = fl.length ? { [name]: fl } : {}
  const p = present(data, name, errors, 'ListField', o)
  if (p.skip) return p.value as any
  const v = p.value
  if (typeof v === 'string' || !Array.isArray(v)) { push(errors, name, fmt('ListField.not_a_list', { input_type: typeof v === 'string' ? 'str' : typeof v === 'object' ? 'dict' : typeof v })); return }
  if (!v.length && o.allowEmpty === false) { push(errors, name, fmt('ListField.empty')); return }
  const itemErrors: Errors = {}, out: T[] = []
  v.forEach((x, i) => { const r = item(x, i, itemErrors); if (r !== undefined) out.push(r) })
  if (Object.keys(itemErrors).length) { errors[name] = itemErrors; return }
  return out
}
