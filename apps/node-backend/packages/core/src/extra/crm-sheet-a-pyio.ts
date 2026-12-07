// Small CPython stand-ins used by the Sheet ports: csv.reader / csv.writer (excel dialect, any delimiter),
// json.dumps (default separators, ensure_ascii, optional sort_keys), datetime.isoformat() of an aware UTC
// datetime, and date.fromisoformat().

/** list(csv.reader(io.StringIO(text), delimiter=d)) — excel dialect, strict=False. */
export function pyCsvRead(text: string, delimiter = ','): string[][] {
  const rows: string[][] = []
  let row: string[] = [], field = '', state: 'start' | 'field' | 'quoted' | 'quote_in_quoted' = 'start'
  let pending = false // a record is open
  const endField = () => { row.push(field); field = '' }
  const endRecord = () => { rows.push(row); row = []; pending = false }
  let i = 0
  while (i < text.length) {
    const c = text[i]
    if (state === 'start') {
      if (c === '\n' || c === '\r') {
        // Empty line (or end of a record just closed): Python yields [] for a blank line.
        if (pending) { endField(); endRecord() } else rows.push([])
        if (c === '\r' && text[i + 1] === '\n') i++
        i++; continue
      }
      pending = true
      if (c === '"') { state = 'quoted'; i++; continue }
      if (c === delimiter) { endField(); i++; continue }
      field += c; state = 'field'; i++; continue
    }
    if (state === 'field') {
      if (c === '\n' || c === '\r') {
        endField(); endRecord(); state = 'start'
        if (c === '\r' && text[i + 1] === '\n') i++
        i++; continue
      }
      if (c === delimiter) { endField(); state = 'start'; i++; continue }
      field += c; i++; continue
    }
    if (state === 'quoted') {
      if (c === '"') { state = 'quote_in_quoted'; i++; continue }
      field += c; i++; continue
    }
    // quote_in_quoted
    if (c === '"') { field += '"'; state = 'quoted'; i++; continue }
    if (c === delimiter) { endField(); state = 'start'; i++; continue }
    if (c === '\n' || c === '\r') {
      endField(); endRecord(); state = 'start'
      if (c === '\r' && text[i + 1] === '\n') i++
      i++; continue
    }
    field += c; state = 'field'; i++
  }
  if (pending || state !== 'start') { endField(); endRecord() }
  return rows
}

/** csv.writer(out, delimiter=d, lineterminator='\n').writerows(rows) (QUOTE_MINIMAL). */
export function pyCsvWrite(rows: string[][], delimiter = ',', lineterminator = '\n'): string {
  const quote = (f: string) => (f.includes(delimiter) || f.includes('"') || f.includes('\n') || f.includes('\r'))
    ? '"' + f.replace(/"/g, '""') + '"' : f
  return rows.map(r => (r.length === 1 && r[0] === '' ? '""' : r.map(quote).join(delimiter)) + lineterminator).join('')
}

function jsonStr(s: string): string {
  let out = '"'
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i), ch = s[i]
    if (ch === '"') out += '\\"'
    else if (ch === '\\') out += '\\\\'
    else if (ch === '\n') out += '\\n'
    else if (ch === '\r') out += '\\r'
    else if (ch === '\t') out += '\\t'
    else if (ch === '\b') out += '\\b'
    else if (ch === '\f') out += '\\f'
    else if (c < 0x20 || c > 0x7e) out += '\\u' + c.toString(16).padStart(4, '0')
    else out += ch
  }
  return out + '"'
}

/** json.dumps(value, sort_keys=...) with Python's default separators and ensure_ascii=True. */
export function pyJsonDumps(value: unknown, { sort_keys = false } = {}): string {
  const enc = (v: unknown): string => {
    if (v === null || v === undefined) return 'null'
    if (v === true) return 'true'
    if (v === false) return 'false'
    if (typeof v === 'number') return Number.isFinite(v) ? String(v) : (Number.isNaN(v) ? 'NaN' : v > 0 ? 'Infinity' : '-Infinity')
    if (typeof v === 'bigint') return v.toString()
    if (typeof v === 'string') return jsonStr(v)
    if (Array.isArray(v)) return '[' + v.map(enc).join(', ') + ']'
    if (typeof v === 'object') {
      let keys = Object.keys(v as object)
      if (sort_keys) keys = keys.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      return '{' + keys.map(k => jsonStr(k) + ': ' + enc((v as any)[k])).join(', ') + '}'
    }
    return jsonStr(String(v))
  }
  return enc(value)
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0')

/**
 * datetime.isoformat() of an aware UTC datetime (Django returns UTC datetimes with USE_TZ=True):
 * "YYYY-MM-DDTHH:MM:SS[.ffffff]+00:00". Accepts a Date or Postgres timestamptz text (microseconds kept).
 */
export function pyIsoUtc(value: Date | string): string {
  let ms: number, micro: string
  if (value instanceof Date) {
    ms = value.getTime()
    micro = pad(((ms % 1000) + 1000) % 1000, 3) + '000'
  } else {
    const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}(?::?\d{2})?)?$/.exec(value.trim())
    if (!m) throw new Error(`Unparseable timestamp: ${value}`)
    let tz = m[4] ?? 'Z'
    if (/^[+-]\d{2}$/.test(tz)) tz += ':00'
    micro = (m[3] ?? '').padEnd(6, '0')
    ms = Date.parse(`${m[1]}T${m[2]}${tz}`)
  }
  const d = new Date(ms)
  const base = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`
  return `${base}${micro === '000000' ? '' : '.' + micro}+00:00`
}

/** DRF JSONEncoder rendering of an aware UTC datetime: isoformat with "+00:00" replaced by "Z". */
export function drfUtc(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null
  return pyIsoUtc(value).replace(/\+00:00$/, 'Z')
}

/** Python ValueError stand-in for date parsing helpers. */
export class PyValueError extends Error {
  constructor(msg: string) { super(msg); this.name = 'ValueError' }
}

/** Is (y, m, d) a real calendar date (year 1..9999)? */
export function validYmd(y: number, m: number, d: number): boolean {
  if (!(y >= 1 && y <= 9999 && m >= 1 && m <= 12 && d >= 1)) return false
  const dim = new Date(Date.UTC(2000, m, 0)).getUTCDate()
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0
  return d <= (m === 2 ? (leap ? 29 : 28) : dim)
}

export const ymd = (y: number, m: number, d: number) => `${pad(y, 4)}-${pad(m)}-${pad(d)}`

/** date.fromisoformat(s) (Python 3.11+): YYYY-MM-DD, YYYYMMDD, YYYY-Www[-D], YYYYWww[D]. Returns ISO text. */
export function pyDateFromIso(s: unknown): string {
  if (typeof s !== 'string') throw new TypeError('fromisoformat: argument must be str')
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s) ?? /^(\d{4})(\d{2})(\d{2})$/.exec(s)
  if (m) {
    const [y, mo, d] = [+m[1], +m[2], +m[3]]
    if (!validYmd(y, mo, d)) throw new PyValueError(`Invalid isoformat string: '${s}'`)
    return ymd(y, mo, d)
  }
  m = /^(\d{4})-?W(\d{2})(?:-?(\d))?$/.exec(s)
  if (m && (s.includes('-') ? /^\d{4}-W\d{2}(-\d)?$/.test(s) : true)) {
    const y = +m[1], w = +m[2], wd = m[3] ? +m[3] : 1
    if (w < 1 || w > 53 || wd < 1 || wd > 7) throw new PyValueError(`Invalid isoformat string: '${s}'`)
    const jan4 = new Date(Date.UTC(y, 0, 4))
    const monday = Date.UTC(y, 0, 4) - (((jan4.getUTCDay() + 6) % 7) * 86400000)
    if (w === 53) {
      const jan1 = new Date(Date.UTC(y, 0, 1)).getUTCDay()
      const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0
      if (!(jan1 === 4 || (leap && jan1 === 3))) throw new PyValueError(`Invalid isoformat string: '${s}'`)
    }
    const d = new Date(monday + ((w - 1) * 7 + (wd - 1)) * 86400000)
    return ymd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate())
  }
  throw new PyValueError(`Invalid isoformat string: '${s}'`)
}

/** date + timedelta(days=n) on ISO text. */
export function addDays(iso: string, n: number): string {
  const d = new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000)
  return ymd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate())
}

const PY_WS = '\t\n\x0b\x0c\r\x1c-\x1f \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000'
const PY_STRIP = new RegExp(`^[${PY_WS}]+|[${PY_WS}]+$`, 'g')
/** str.strip() with Python's whitespace set (JS trim() also strips U+FEFF and misses \x1c-\x1f, \x85). */
export const pyStrip = (s: string) => s.replace(PY_STRIP, '')

/** int(str) for ASCII digits: surrounding whitespace, sign and '_' between digits allowed; else ValueError. */
export function pyInt(s: string): number {
  const t = pyStrip(s)
  if (!/^[+-]?\d+(?:_\d+)*$/.test(t)) throw new PyValueError(`invalid literal for int() with base 10: '${s}'`)
  return Number(t.replace(/_/g, ''))
}

/** str.splitlines()[0] (IndexError -> undefined). */
export function pyFirstLine(s: string): string | undefined {
  if (!s) return undefined
  return s.split(/\r\n|[\n\r\x0b\x0c\x1c\x1d\x1e\x85\u2028\u2029]/)[0]
}

const PY_LSTRIP = new RegExp(`^[${PY_WS}]+`)
/** str.lstrip() with Python's whitespace set. */
export const pyLstrip = (s: string) => s.replace(PY_LSTRIP, '')
