// Read-only .xlsx reader that behaves like openpyxl 3.1 load_workbook(read_only=True, keep_links=False):
// same cell values (int vs float, dates from date formats, '=' formulas unless data_only, cached values when
// data_only), same row padding of iter_rows, the same styles (font/fill/border/alignment/number_format) and the
// raw theme XML. Python value types: int -> bigint, float -> number, datetime/date/time/timedelta -> Xl* classes.
// Used by leave_domain (attendance imports and the private attendance sheet viewer).
import JSZip from 'jszip'

// ---------------------------------------------------------------- Python-like values
const pad = (n: number, w = 2) => String(n).padStart(w, '0')

export class XlDate {
  constructor(readonly year: number, readonly month: number, readonly day: number) {}
  /** Python weekday(): Monday 0 .. Sunday 6 */
  weekday() { return (new Date(Date.UTC(this.year, this.month - 1, this.day)).getUTCDay() + 6) % 7 }
  isoformat() { return `${pad(this.year, 4)}-${pad(this.month)}-${pad(this.day)}` }
  toString() { return this.isoformat() }
  strftime(fmt: string) { return strftime(fmt, this.year, this.month, this.day, 0, 0, 0) }
  static fromOrdinalDays(days: number) { const d = new Date(days * 86400000); return new XlDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()) }
}

export class XlDateTime extends XlDate {
  constructor(year: number, month: number, day: number, readonly hour = 0, readonly minute = 0, readonly second = 0, readonly microsecond = 0) { super(year, month, day) }
  date() { return new XlDate(this.year, this.month, this.day) }
  isoformat() { return `${super.isoformat()}T${timeStr(this.hour, this.minute, this.second, this.microsecond)}` }
  toString() { return `${super.isoformat()} ${timeStr(this.hour, this.minute, this.second, this.microsecond)}` }
  strftime(fmt: string) { return strftime(fmt, this.year, this.month, this.day, this.hour, this.minute, this.second) }
}

export class XlTime {
  constructor(readonly hour = 0, readonly minute = 0, readonly second = 0, readonly microsecond = 0) {}
  isoformat() { return timeStr(this.hour, this.minute, this.second, this.microsecond) }
  toString() { return this.isoformat() }
  strftime(fmt: string) { return strftime(fmt, 1900, 1, 1, this.hour, this.minute, this.second) }
  /** datetime.time.fromisoformat (Python 3.11+ grammar subset: HH[:MM[:SS[.ffffff]]], optional offset ignored). */
  static fromisoformat(value: unknown): XlTime | null {
    if (typeof value !== 'string') return null
    const m = /^T?(\d{2})(?::?(\d{2})(?::?(\d{2})(?:[.,](\d{1,6}))?)?)?(?:Z|[+-]\d{2}(?::?\d{2})?)?$/.exec(value)
    if (!m) return null
    const h = Number(m[1]), mi = Number(m[2] ?? 0), s = Number(m[3] ?? 0)
    const us = m[4] ? Number(m[4].padEnd(6, '0')) : 0
    if (h > 23 || mi > 59 || s > 59) return null
    return new XlTime(h, mi, s, us)
  }
}

export class XlTimedelta {
  constructor(readonly days: number, readonly seconds: number, readonly microseconds: number) {}
  toString() {
    const hh = Math.floor(this.seconds / 3600), mm = Math.floor((this.seconds % 3600) / 60), ss = this.seconds % 60
    let s = `${hh}:${pad(mm)}:${pad(ss)}`
    if (this.microseconds) s += '.' + pad(this.microseconds, 6)
    if (this.days) s = `${this.days} day${Math.abs(this.days) !== 1 ? 's' : ''}, ` + s
    return s
  }
}

function timeStr(h: number, m: number, s: number, us: number) { return `${pad(h)}:${pad(m)}:${pad(s)}${us ? '.' + pad(us, 6) : ''}` }
function strftime(fmt: string, y: number, mo: number, d: number, h: number, mi: number, s: number) {
  return fmt.replace(/%([dmYHMSy%])/g, (_, c: string) => ({ d: pad(d), m: pad(mo), Y: pad(y, 4), y: pad(y % 100), H: pad(h), M: pad(mi), S: pad(s), '%': '%' } as Record<string, string>)[c])
}

export type XlValue = null | string | boolean | bigint | number | XlDate | XlDateTime | XlTime | XlTimedelta

/** Python repr/str of a float. */
export function pyFloatRepr(n: number): string {
  if (Number.isNaN(n)) return 'nan'
  if (!Number.isFinite(n)) return n > 0 ? 'inf' : '-inf'
  if (n === 0) return Object.is(n, -0) ? '-0.0' : '0.0'
  const [mant, e] = n.toExponential().split('e')
  const exp = Number(e)
  if (exp < -4 || exp >= 16) return `${mant}e${exp < 0 ? '-' : '+'}${pad(Math.abs(exp))}`
  const neg = mant.startsWith('-')
  const digits = mant.replace('-', '').replace('.', '')
  let out: string
  if (exp >= 0) {
    const intLen = exp + 1
    out = digits.length <= intLen ? digits.padEnd(intLen, '0') + '.0' : digits.slice(0, intLen) + '.' + digits.slice(intLen)
  } else out = '0.' + '0'.repeat(-exp - 1) + digits
  return (neg ? '-' : '') + out
}

/** Python str(value) for a cell value. */
export function pyStr(v: XlValue | undefined): string {
  if (v === null || v === undefined) return 'None'
  if (typeof v === 'boolean') return v ? 'True' : 'False'
  if (typeof v === 'bigint') return v.toString()
  if (typeof v === 'number') return pyFloatRepr(v)
  return String(v)
}

/** isinstance(value, (int, float)) — bool is an int in Python. */
export const isPyNumber = (v: unknown): v is bigint | number | boolean => typeof v === 'bigint' || typeof v === 'number' || typeof v === 'boolean'
/** isinstance(value, (date, datetime)) */
export const isPyDate = (v: unknown): v is XlDate => v instanceof XlDate

// ---------------------------------------------------------------- tiny XML reader (ElementTree-like)
export interface XNode { name: string; attrs: Record<string, string>; text: string | null; children: XNode[] }

function decode(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (_, e: string) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))
    return ({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" } as Record<string, string>)[e]
  }).replace(/\r\n?/g, '\n')
}
const local = (q: string) => q.slice(q.indexOf(':') + 1)
const ATTR = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
const TOKEN = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!([^>]*)>|<(\/)?([^\s>/]+)([^>]*?)(\/)?>|([^<]+)/g

/** iterparse(..., events=('end',)) restricted to elements whose local name is in `wanted` (whole subtree built). */
export function* iterElements(xml: string, wanted: Set<string> | null): Generator<XNode> {
  const stack: XNode[] = []
  let depthWanted = 0
  TOKEN.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = TOKEN.exec(xml))) {
    if (m[2] !== undefined) throw new Error('DTDs are not allowed')
    if (m[1] !== undefined || m[7] !== undefined) {
      const text = m[1] !== undefined ? m[1] : decode(m[7])
      const top = stack[stack.length - 1]
      if (top && depthWanted) {
        if (top.children.length === 0) top.text = (top.text ?? '') + text
      }
      continue
    }
    if (m[4] === undefined) continue
    const name = local(m[4])
    if (m[3]) { // close
      const node = stack.pop()!
      if (wanted === null || wanted.has(node.name)) { depthWanted--; yield node }
      continue
    }
    const attrs: Record<string, string> = {}
    ATTR.lastIndex = 0
    let a: RegExpExecArray | null
    while ((a = ATTR.exec(m[5]))) attrs[a[1]] = decode(a[2] ?? a[3])
    const isWanted = wanted === null || wanted.has(name)
    const node: XNode = { name, attrs, text: null, children: [] }
    if (depthWanted || isWanted) {
      const parent = stack[stack.length - 1]
      if (parent && depthWanted) parent.children.push(node)
    }
    if (m[6]) { if (isWanted) yield node; continue }
    stack.push(node)
    if (isWanted) depthWanted++
  }
}

/** Whole document as a tree (small parts only). */
export function parseXml(xml: string): XNode {
  let root: XNode | null = null
  for (const n of iterElements(xml, null)) root = n
  if (!root) throw new Error('Empty XML document')
  return root
}
export const find = (n: XNode | undefined | null, name: string) => n?.children.find(c => c.name === name)
export const findAll = (n: XNode | undefined | null, name: string) => n?.children.filter(c => c.name === name) ?? []
export function findDeep(n: XNode, name: string): XNode | undefined {
  for (const c of n.children) { if (c.name === name) return c; const d = findDeep(c, name); if (d) return d }
}
/** Text.from_tree(node).content: plain <t> plus the <t> of each rich run (phonetic runs ignored). */
function textContent(n: XNode): string {
  const parts: string[] = []
  const t = find(n, 't'); if (t?.text != null) parts.push(t.text)
  for (const r of findAll(n, 'r')) { const rt = find(r, 't'); if (rt?.text != null) parts.push(rt.text) }
  return parts.join('')
}

// ---------------------------------------------------------------- styles
export interface XlColor { type: 'rgb' | 'indexed' | 'theme' | 'auto'; rgb: string | null; indexed: number | null; theme: number | null; tint: number }
export interface XlFont { name: string | null; sz: number | null; bold: boolean | null; italic: boolean | null; underline: string | null; color: XlColor | null }
export interface XlFill { kind: 'pattern' | 'gradient'; patternType: string | null; fgColor: XlColor }
export interface XlSide { style: string | null; color: XlColor | null }
export interface XlBorder { left: XlSide | null; right: XlSide | null; top: XlSide | null; bottom: XlSide | null }
export interface XlAlignment { horizontal: string | null; vertical: string | null; wrap_text: boolean | null }
interface StyleArray { fontId: number; fillId: number; borderId: number; numFmtId: number; alignmentId: number }

const pyBool = (v: string | undefined | true): boolean => v === true ? true : !['false', 'f', '0'].includes(String(v))
const nestedBool = (n: XNode | undefined) => (n ? pyBool(n.attrs.val ?? true) : null)

function parseColor(n: XNode | undefined): XlColor | null {
  if (!n) return null
  const a = n.attrs
  const tint = a.tint !== undefined ? Number(a.tint) : 0
  if (a.indexed !== undefined) return { type: 'indexed', rgb: null, indexed: parseInt(a.indexed, 10), theme: null, tint }
  if (a.theme !== undefined) return { type: 'theme', rgb: null, indexed: null, theme: parseInt(a.theme, 10), tint }
  if (a.auto !== undefined) return { type: 'auto', rgb: null, indexed: null, theme: null, tint }
  let rgb = a.rgb ?? '00000000'
  if (rgb.length === 6) rgb = '00' + rgb
  return { type: 'rgb', rgb, indexed: null, theme: null, tint }
}
const DEFAULT_COLOR = (): XlColor => ({ type: 'rgb', rgb: '00000000', indexed: null, theme: null, tint: 0 })

function parseFont(n: XNode): XlFont {
  const u = find(n, 'u')
  const uval = u ? (u.attrs.val ?? 'single') : null
  return {
    name: find(n, 'name')?.attrs.val ?? null,
    sz: find(n, 'sz')?.attrs.val !== undefined ? Number(find(n, 'sz')!.attrs.val) : null,
    bold: nestedBool(find(n, 'b')), italic: nestedBool(find(n, 'i')),
    underline: uval === 'none' ? null : uval,
    color: parseColor(find(n, 'color')),
  }
}
function parseFill(n: XNode): XlFill {
  const p = find(n, 'patternFill')
  if (!p) return { kind: find(n, 'gradientFill') ? 'gradient' : 'pattern', patternType: null, fgColor: DEFAULT_COLOR() }
  return { kind: 'pattern', patternType: p.attrs.patternType ?? null, fgColor: parseColor(find(p, 'fgColor')) ?? DEFAULT_COLOR() }
}
function parseSide(n: XNode | undefined): XlSide | null {
  if (!n) return null
  return { style: n.attrs.style ?? null, color: parseColor(find(n, 'color')) }
}
function parseBorder(n: XNode): XlBorder {
  return { left: parseSide(find(n, 'left')), right: parseSide(find(n, 'right')), top: parseSide(find(n, 'top')), bottom: parseSide(find(n, 'bottom')) }
}

export const BUILTIN_FORMATS: Record<number, string> = {
  0: 'General', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 5: '"$"#,##0_);("$"#,##0)', 6: '"$"#,##0_);[Red]("$"#,##0)',
  7: '"$"#,##0.00_);("$"#,##0.00)', 8: '"$"#,##0.00_);[Red]("$"#,##0.00)', 9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?',
  13: '# ??/??', 14: 'mm-dd-yy', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm',
  21: 'h:mm:ss', 22: 'm/d/yy h:mm', 37: '#,##0_);(#,##0)', 38: '#,##0_);[Red](#,##0)', 39: '#,##0.00_);(#,##0.00)',
  40: '#,##0.00_);[Red](#,##0.00)', 41: '_(* #,##0_);_(* \\(#,##0\\);_(* "-"_);_(@_)', 42: '_("$"* #,##0_);_("$"* \\(#,##0\\);_("$"* "-"_);_(@_)',
  43: '_(* #,##0.00_);_(* \\(#,##0.00\\);_(* "-"??_);_(@_)', 44: '_("$"* #,##0.00_)_("$"* \\(#,##0.00\\)_("$"* "-"??_)_(@_)',
  45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mmss.0', 48: '##0.0E+0', 49: '@',
}
const BUILTIN_REVERSE = new Map(Object.entries(BUILTIN_FORMATS).map(([k, v]) => [v, Number(k)]))
const STRIP_RE = /".*?"|\[(?!hh?\]|mm?\]|ss?\])[^\]]*\]/g
const TIMEDELTA_RE = /\[hh?\](:mm(:ss(\.0*)?)?)?|\[mm?\](:ss(\.0*)?)?|\[ss?\](\.0*)?/i
export function is_date_format(fmt: string | null | undefined) {
  if (fmt == null) return false
  const f = fmt.split(';')[0].replace(STRIP_RE, '')
  return /(?<![_\\])[dmhysDMHYS]/.test(f)
}
export function is_timedelta_format(fmt: string | null | undefined) {
  if (fmt == null) return false
  return TIMEDELTA_RE.test(fmt.split(';')[0])
}

interface Styles {
  fonts: XlFont[]; fills: XlFill[]; borders: XlBorder[]; alignments: XlAlignment[]; cellStyles: StyleArray[]
  numberFormats: string[]; dateFormats: Set<number>; timedeltaFormats: Set<number>
}

function parseStyles(xml: string | null): Styles {
  const defaults: Styles = {
    fonts: [{ name: 'Calibri', sz: 11, bold: false, italic: false, underline: null, color: { type: 'theme', rgb: null, indexed: null, theme: 1, tint: 0 } }],
    fills: [{ kind: 'pattern', patternType: null, fgColor: DEFAULT_COLOR() }, { kind: 'pattern', patternType: 'gray125', fgColor: DEFAULT_COLOR() }],
    borders: [{ left: null, right: null, top: null, bottom: null }],
    alignments: [{ horizontal: null, vertical: null, wrap_text: null }],
    cellStyles: [{ fontId: 0, fillId: 0, borderId: 0, numFmtId: 0, alignmentId: 0 }],
    numberFormats: [], dateFormats: new Set(), timedeltaFormats: new Set(),
  }
  if (xml === null) return defaults
  const root = parseXml(xml)
  const custom = new Map<number, string>()
  for (const f of findAll(find(root, 'numFmts'), 'numFmt')) custom.set(Number(f.attrs.numFmtId), f.attrs.formatCode)
  const xfs = findAll(find(root, 'cellXfs'), 'xf')
  if (!xfs.length) return defaults
  const alignments: XlAlignment[] = [{ horizontal: null, vertical: null, wrap_text: null }]
  const alignKey = (a: XlAlignment) => JSON.stringify(a)
  const alignIndex = new Map([[alignKey(alignments[0]), 0]])
  const numberFormats: string[] = []
  const dateFormats = new Set<number>(), timedeltaFormats = new Set<number>()
  const cellStyles = xfs.map((xf, idx) => {
    const al = find(xf, 'alignment')
    let alignmentId = 0
    if (al) {
      const a: XlAlignment = { horizontal: al.attrs.horizontal ?? null, vertical: al.attrs.vertical ?? null, wrap_text: al.attrs.wrapText !== undefined ? pyBool(al.attrs.wrapText) : null }
      const k = alignKey(a)
      if (!alignIndex.has(k)) { alignIndex.set(k, alignments.length); alignments.push(a) }
      alignmentId = alignIndex.get(k)!
    }
    let numFmtId = Number(xf.attrs.numFmtId ?? 0)
    let fmt: string | null
    if (custom.has(numFmtId)) {
      fmt = custom.get(numFmtId)!
      if (BUILTIN_REVERSE.has(fmt)) numFmtId = BUILTIN_REVERSE.get(fmt)!
      else {
        let i = numberFormats.indexOf(fmt)
        if (i < 0) { i = numberFormats.length; numberFormats.push(fmt) }
        numFmtId = i + 164
      }
    } else fmt = BUILTIN_FORMATS[numFmtId] ?? null
    if (is_date_format(fmt)) dateFormats.add(idx)
    if (is_timedelta_format(fmt)) timedeltaFormats.add(idx)
    return { fontId: Number(xf.attrs.fontId ?? 0), fillId: Number(xf.attrs.fillId ?? 0), borderId: Number(xf.attrs.borderId ?? 0), numFmtId, alignmentId }
  })
  return {
    fonts: findAll(find(root, 'fonts'), 'font').map(parseFont),
    fills: findAll(find(root, 'fills'), 'fill').map(parseFill),
    borders: findAll(find(root, 'borders'), 'border').map(parseBorder),
    alignments, cellStyles, numberFormats, dateFormats, timedeltaFormats,
  }
}

// ---------------------------------------------------------------- cells
export class XlCell {
  constructor(private sheet: XlSheet | null, readonly row: number, readonly column: number, readonly value: XlValue,
              readonly data_type: string, readonly _style_id: number | undefined) {}
  private get style(): StyleArray | null {
    if (!this.sheet) return null
    const s = this.sheet.parent.styles.cellStyles[this._style_id ?? 0]
    if (!s) throw new Error('IndexError: style index out of range')
    return s
  }
  get font(): XlFont | null { const s = this.style; return s ? this.sheet!.parent.styles.fonts[s.fontId] : null }
  get fill(): XlFill | null { const s = this.style; return s ? this.sheet!.parent.styles.fills[s.fillId] : null }
  get border(): XlBorder | null { const s = this.style; return s ? this.sheet!.parent.styles.borders[s.borderId] : null }
  get alignment(): XlAlignment | null { const s = this.style; return s ? this.sheet!.parent.styles.alignments[s.alignmentId] : null }
  get number_format(): string | null {
    const s = this.style
    if (!s) return null
    if (s.numFmtId < 164) return BUILTIN_FORMATS[s.numFmtId] ?? 'General'
    return this.sheet!.parent.styles.numberFormats[s.numFmtId - 164]
  }
}
/** openpyxl EMPTY_CELL */
export const EMPTY_CELL = new XlCell(null, 0, 0, null, 'n', undefined)

interface RawCell { row: number; column: number; value: XlValue; data_type: string; style_id: number }

function columnIndex(letters: string) { let n = 0; for (const c of letters.toUpperCase()) n = n * 26 + (c.charCodeAt(0) - 64); return n }
export function coordinate_to_tuple(coord: string): [number, number] {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(coord)
  if (!m) throw new Error(`Invalid cell coordinates (${coord})`)
  return [Number(m[2]), columnIndex(m[1])]
}
export const column_index_from_string = (s: string) => {
  if (!/^[A-Za-z]{1,3}$/.test(s)) throw new Error(`${s} is not a valid column name`)
  return columnIndex(s)
}
/** range_boundaries('A1:C3') -> [min_col, min_row, max_col, max_row] */
export function range_boundaries(ref: string): [number, number, number, number] {
  const [a, b = a] = ref.split(':')
  const [r1, c1] = coordinate_to_tuple(a), [r2, c2] = coordinate_to_tuple(b)
  return [c1, r1, c2, r2]
}

const WINDOWS_EPOCH = Date.UTC(1899, 11, 30)
const MAC_EPOCH = Date.UTC(1904, 0, 1)

/** Python round() on a float (ties to even). */
export function pyRound(x: number): number {
  const r = Math.round(x)
  if (Math.abs(x % 1) === 0.5 && r % 2 !== 0) return r - 1
  return r
}

/** openpyxl.utils.datetime.from_excel */
function from_excel(value: number, epoch: number, timedelta: boolean): XlValue {
  if (timedelta) {
    const totalUs = Math.round(value * 86400 * 1e6)
    let micro = ((totalUs % 1e6) + 1e6) % 1e6
    let secs = (totalUs - micro) / 1e6
    if (micro) { micro = pyRound(micro / 1000) * 1000; if (micro >= 1e6) { secs += 1; micro -= 1e6 } }
    const days = Math.floor(secs / 86400)
    return new XlTimedelta(days, secs - days * 86400, micro)
  }
  const day = Math.floor(value)
  const fraction = value - day
  let diffMs = pyRound(fraction * 86400 * 1000)
  if (value >= 0 && value < 1 && diffMs < 86400000) {
    const s = Math.floor(diffMs / 1000)
    return new XlTime(Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60, (diffMs % 1000) * 1000)
  }
  let d = day
  if (value > 0 && value < 60 && epoch === WINDOWS_EPOCH) d += 1
  const ms = epoch + d * 86400000 + diffMs
  const dt = new Date(ms)
  const y = dt.getUTCFullYear()
  if (!Number.isFinite(ms) || y < 1 || y > 9999) throw new RangeError('date out of range')
  return new XlDateTime(y, dt.getUTCMonth() + 1, dt.getUTCDate(), dt.getUTCHours(), dt.getUTCMinutes(), dt.getUTCSeconds(), dt.getUTCMilliseconds() * 1000)
}

function from_ISO8601(s: string): XlValue {
  const m = /^((\d{4})-(\d{2})-(\d{2}))?T?((\d{2}):(\d{2})(:(\d{2})(\.\d{1,3})?)?)?Z?/.exec(s)
  if (!s || !m || !(m[1] || m[5])) return null
  const us = m[10] ? Math.trunc(parseFloat(m[10]) * 1_000_000) : 0
  if (!m[1]) return new XlTime(+m[6], +m[7], +(m[9] ?? 0), us)
  if (!m[5]) return new XlDate(+m[2], +m[3], +m[4])
  return new XlDateTime(+m[2], +m[3], +m[4], +m[6], +m[7], +(m[9] ?? 0), us)
}

/** WorkSheetParser._cast_number */
function castNumber(v: string): bigint | number {
  if (v.includes('.') || v.includes('E') || v.includes('e')) {
    const n = Number(v.trim())
    if (Number.isNaN(n) && !/^\s*[-+]?nan\s*$/i.test(v)) throw new Error(`could not convert string to float: '${v}'`)
    return n
  }
  return BigInt(v.trim())
}

/** Shared-formula translation (openpyxl Translator): shift relative A1 references by the offset to `dest`. */
function translateFormula(formula: string, origin: string, dest: string): string {
  const [or, oc] = coordinate_to_tuple(origin), [dr, dc] = coordinate_to_tuple(dest)
  const dRow = dr - or, dCol = dc - oc
  const letters = (n: number) => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26) } return s }
  return formula.split(/("[^"]*"|'[^']*')/).map((part, i) => i % 2 ? part : part.replace(/(\$?)([A-Z]{1,3})(\$?)(\d+)(?![\w(])/g, (all, ca: string, col: string, ra: string, row: string) => {
    const c = ca ? col : letters(columnIndex(col) + dCol)
    const r = ra ? row : String(Number(row) + dRow)
    return `${ca}${c}${ra}${r}`
  })).join('')
}

// ---------------------------------------------------------------- worksheets
export interface IterRowsOptions { min_row?: number; max_row?: number; min_col?: number; max_col?: number }

export class XlSheet {
  sheet_state = 'visible'
  _min_row = 1; _min_column = 1
  _max_row: number | null = null; _max_column: number | null = null
  constructor(readonly parent: XlWorkbook, readonly title: string, readonly _worksheet_path: string, readonly xml: string) {
    // parse_dimensions: <dimension ref> before <sheetData>
    const head = xml.slice(0, Math.max(0, xml.indexOf('<sheetData') >= 0 ? xml.indexOf('<sheetData') : xml.length)).slice(0, 1 << 16)
    const dim = /<(?:\w+:)?dimension\s+ref\s*=\s*"([^"]*)"/.exec(head)
    if (dim) {
      try {
        const [minCol, minRow, maxCol, maxRow] = range_boundaries(dim[1])
        this._min_column = minCol; this._min_row = minRow; this._max_column = maxCol; this._max_row = maxRow
      } catch { /* openpyxl would fail later on bad dimensions; keep it unsized */ }
    }
  }
  get max_row() { return this._max_row }
  get max_column() { return this._max_column }
  reset_dimensions() { this._max_row = this._max_column = null }

  /** WorkSheetParser.parse() rows: (row index, raw cells). */
  *parsedRows(): Generator<[number, RawCell[]]> {
    const wb = this.parent
    const sharedFormulae = new Map<string, [string, string]>()
    let rowCounter = 0
    for (const row of iterElements(this.xml, new Set(['row']))) {
      if (row.attrs.r !== undefined) {
        const f = Number(row.attrs.r)
        if (!Number.isInteger(f)) throw new Error(`${row.attrs.r} is not a valid row number`)
        rowCounter = f
      } else rowCounter += 1
      let colCounter = 0
      const cells: RawCell[] = []
      for (const el of row.children) {
        let data_type = el.attrs.t ?? 'n'
        const coordinate = el.attrs.r
        const style_id = el.attrs.s ? parseInt(el.attrs.s, 10) : 0
        let value: XlValue = data_type === 'inlineStr' ? null : (find(el, 'v')?.text || null)
        let r: number, c: number
        if (coordinate) { [r, c] = coordinate_to_tuple(coordinate); colCounter = c } else { colCounter += 1; r = rowCounter; c = colCounter }
        const formula = find(el, 'f')
        if (!wb.data_only && formula) {
          data_type = 'f'
          let v = '=' + (formula.text ?? '')
          if (formula.attrs.t === 'shared') {
            const si = formula.attrs.si
            const master = sharedFormulae.get(si)
            if (master) v = '=' + translateFormula(master[0].slice(1), master[1], coordinate ?? 'A1')
            else if (v !== '=') sharedFormulae.set(si, [v, coordinate ?? 'A1'])
          }
          value = v
        } else if (value !== null) {
          const raw = value as string
          if (data_type === 'n') {
            const num = castNumber(raw)
            value = num
            if (wb.styles.dateFormats.has(style_id)) {
              data_type = 'd'
              try { value = from_excel(Number(num), wb.epoch, wb.styles.timedeltaFormats.has(style_id)) } catch { data_type = 'e'; value = '#VALUE!' }
            }
          } else if (data_type === 's') value = wb.sharedStrings[parseInt(raw, 10)]
          else if (data_type === 'b') value = Boolean(parseInt(raw, 10))
          else if (data_type === 'str') data_type = 's'
          else if (data_type === 'd') value = from_ISO8601(raw)
        } else if (data_type === 'inlineStr') {
          const child = find(el, 'is')
          if (child) { data_type = 's'; value = textContent(child) }
        }
        cells.push({ row: r, column: c, value, data_type, style_id })
      }
      yield [rowCounter, cells]
    }
  }

  private getRow(cells: RawCell[], minCol: number, maxCol: number | null): XlCell[] {
    if (!cells.length && !maxCol) return []
    const mc = maxCol || cells[cells.length - 1].column
    const out: XlCell[] = new Array(mc + 1 - minCol).fill(EMPTY_CELL)
    for (const c of cells) if (minCol <= c.column && c.column <= mc) out[c.column - minCol] = new XlCell(this, c.row, c.column, c.value, c.data_type, c.style_id)
    return out
  }

  /** ReadOnlyWorksheet._cells_by_row via Worksheet.iter_rows */
  *iter_rows(o: IterRowsOptions = {}): Generator<XlCell[]> {
    const minCol = o.min_col || 1, minRow = o.min_row || 1
    const maxCol = o.max_col || this.max_column
    const maxRow = o.max_row || this.max_row
    const empty = maxCol != null ? new Array(maxCol + 1 - minCol).fill(EMPTY_CELL) : []
    let counter = minRow
    let idx = 1
    for (const [i, row] of this.parsedRows()) {
      idx = i
      if (maxRow != null && idx > maxRow) break
      for (; counter < idx;) { counter++; yield empty }
      if (counter <= idx) { counter++; yield this.getRow(row, minCol, maxCol) }
    }
    if (maxRow != null && maxRow < idx) for (; counter <= maxRow; counter++) yield empty
  }

  /** iter_rows(values_only=True) */
  *iter_values(o: IterRowsOptions = {}): Generator<XlValue[]> {
    for (const row of this.iter_rows(o)) yield row.map(c => c.value)
  }

  /** ws.cell(row, column) */
  cell(row: number, column: number): XlCell {
    for (const r of this.iter_rows({ min_row: row, max_row: row, min_col: column, max_col: column })) if (r.length) return r[0]
    return EMPTY_CELL
  }
  /** ws['B3'] */
  at(coord: string): XlCell { const [r, c] = coordinate_to_tuple(coord); return this.cell(r, c) }
}

export class XlWorkbook {
  worksheets: XlSheet[] = []
  sharedStrings: string[] = []
  styles!: Styles
  epoch = WINDOWS_EPOCH
  loaded_theme: string | null = null
  constructor(readonly data_only: boolean) {}
  get sheetnames() { return this.worksheets.map(s => s.title) }
  /** wb[title] (KeyError when missing) */
  get(title: string): XlSheet {
    const s = this.worksheets.find(w => w.title === title)
    if (!s) throw new Error(`KeyError: Worksheet ${title} does not exist.`)
    return s
  }
  close() { /* the archive is fully in memory */ }
}

export interface ZipEntryInfo { name: string; file_size: number }
/** ZipFile(BytesIO(content)).infolist() (throws on a corrupt archive). */
export async function zipInfolist(content: Buffer): Promise<ZipEntryInfo[]> {
  const zip = await JSZip.loadAsync(content)
  return Object.values(zip.files).map(f => ({ name: f.name, file_size: Number((f as any)._data?.uncompressedSize ?? 0) }))
}
/** archive.read(name) as UTF-8 text, or null when missing. */
export async function zipText(content: Buffer | JSZip, name: string): Promise<string | null> {
  const zip = content instanceof JSZip ? content : await JSZip.loadAsync(content)
  const f = zip.file(name)
  return f ? f.async('string') : null
}

const WORKBOOK_TYPES = [
  'application/vnd.ms-excel.template.macroEnabled.main+xml',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.template.main+xml',
  'application/vnd.ms-excel.sheet.macroEnabled.main+xml',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml',
]
const SHARED_STRINGS = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml'

function resolveTarget(base: string, target: string) {
  if (target.startsWith('/')) return target.slice(1)
  const parts = base.split('/').slice(0, -1)
  for (const p of target.split('/')) { if (p === '..') parts.pop(); else if (p !== '.') parts.push(p) }
  return parts.join('/')
}

/** openpyxl.load_workbook(BytesIO(content), read_only=True, data_only=..., keep_links=False). Throws on bad files. */
export async function load_workbook(content: Buffer, o: { data_only?: boolean } = {}): Promise<XlWorkbook> {
  const zip = await JSZip.loadAsync(content)
  const read = async (name: string) => { const f = zip.file(name); if (!f) throw new Error(`KeyError: There is no item named '${name}' in the archive`); return f.async('string') }
  const manifest = parseXml(await read('[Content_Types].xml'))
  const overrides = findAll(manifest, 'Override')
  let wbPart = WORKBOOK_TYPES.map(ct => overrides.find(x => x.attrs.ContentType === ct)).find(Boolean)?.attrs.PartName
  if (!wbPart && findAll(manifest, 'Default').some(d => WORKBOOK_TYPES.includes(d.attrs.ContentType))) wbPart = '/xl/workbook.xml'
  if (!wbPart) throw new Error('OSError: File contains no valid workbook part')
  const wbPath = wbPart.slice(1)
  const wb = new XlWorkbook(!!o.data_only)
  const ssPart = overrides.find(x => x.attrs.ContentType === SHARED_STRINGS)?.attrs.PartName
  if (ssPart) {
    const xml = await read(ssPart.slice(1))
    for (const si of iterElements(xml, new Set(['si']))) wb.sharedStrings.push(textContent(si).replace(/x005F_/g, ''))
  }
  wb.styles = parseStyles(await zipText(zip, 'xl/styles.xml'))
  wb.loaded_theme = await zipText(zip, 'xl/theme/theme1.xml')
  const book = parseXml(await read(wbPath))
  const pr = find(book, 'workbookPr')
  if (pr && pr.attrs.date1904 !== undefined && pyBool(pr.attrs.date1904)) wb.epoch = MAC_EPOCH
  const relsPath = wbPath.replace(/[^/]*$/, m => `_rels/${m}.rels`)
  const rels = new Map<string, { type: string; target: string }>()
  const relsXml = await zipText(zip, relsPath)
  if (relsXml) for (const r of findAll(parseXml(relsXml), 'Relationship')) rels.set(r.attrs.Id, { type: r.attrs.Type, target: resolveTarget(wbPath, r.attrs.Target) })
  for (const sheet of findAll(find(book, 'sheets'), 'sheet')) {
    const rid = Object.entries(sheet.attrs).find(([k]) => k.endsWith(':id'))?.[1]
    if (!rid) continue
    const rel = rels.get(rid)
    if (!rel) throw new Error(`KeyError: ${rid}`)
    if (!rel.type.endsWith('/worksheet')) continue
    const ws = new XlSheet(wb, sheet.attrs.name, rel.target, await read(rel.target))
    ws.sheet_state = sheet.attrs.state ?? 'visible'
    wb.worksheets.push(ws)
  }
  return wb
}
