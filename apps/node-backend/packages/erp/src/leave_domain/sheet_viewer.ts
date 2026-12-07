// Port of leave_domain/sheet_viewer.py: bounded source formatting for private attendance workbooks, never executable HTML.
import JSZip from 'jszip'
import {
  type XlAlignment, type XlBorder, type XlCell, type XlColor, type XlFill, type XlFont, type XlValue,
  XlDate, XlDateTime, column_index_from_string, find, findDeep, iterElements, load_workbook, parseXml, pyRound, pyStr, range_boundaries,
} from '../../../core/src/extra/erp-leave-a-xlsx.js'

export const MAX_ROWS = 20000
export const MAX_COLUMNS = 40

/** openpyxl.styles.colors.COLOR_INDEX */
export const COLOR_INDEX = [
  '00000000', '00FFFFFF', '00FF0000', '0000FF00', '000000FF', '00FFFF00', '00FF00FF', '0000FFFF', '00000000', '00FFFFFF',
  '00FF0000', '0000FF00', '000000FF', '00FFFF00', '00FF00FF', '0000FFFF', '00800000', '00008000', '00000080', '00808000',
  '00800080', '00008080', '00C0C0C0', '00808080', '009999FF', '00993366', '00FFFFCC', '00CCFFFF', '00660066', '00FF8080',
  '000066CC', '00CCCCFF', '00000080', '00FF00FF', '00FFFF00', '0000FFFF', '00800080', '00800000', '00008080', '000000FF',
  '0000CCFF', '00CCFFFF', '00CCFFCC', '00FFFF99', '0099CCFF', '00FF99CC', '00CC99FF', '00FFCC99', '003366FF', '0033CCCC',
  '0099CC00', '00FFCC00', '00FF9900', '00FF6600', '00666699', '00969696', '00003366', '00339966', '00003300', '00333300',
  '00993300', '00993366', '00333399', '00333333',
] as const

const isNumberLike = (v: XlValue) => typeof v === 'bigint' || typeof v === 'number' || v instanceof XlDate

export function display_value(cell: Pick<XlCell, 'value' | 'number_format'>): string {
  const value = cell.value
  if (value === null || value === undefined) return ''
  if (value instanceof XlDate) {
    const number_format = (cell.number_format ?? '').toLowerCase()
    if (number_format.includes('dd/mm') || number_format.includes('d/m')) return value.strftime('%d/%m/%Y')
    if (number_format.includes('mm/dd')) return value.strftime('%m/%d/%Y')
    if (number_format.includes('yy')) return value.strftime('%Y-%m-%d')
    return value.isoformat()
  }
  return Array.from(pyStr(value)).slice(0, 2000).join('')
}

// ---------------------------------------------------------------- colorsys (Python 3.12)
const pyMod1 = (x: number) => { const r = x % 1.0; return r !== 0 && r < 0 ? r + 1.0 : r === 0 ? 0 : r }
export function rgb_to_hls(r: number, g: number, b: number): [number, number, number] {
  const maxc = Math.max(r, g, b), minc = Math.min(r, g, b)
  const sumc = maxc + minc, rangec = maxc - minc
  const l = sumc / 2.0
  if (minc === maxc) return [0.0, l, 0.0]
  const s = l <= 0.5 ? rangec / sumc : rangec / (2.0 - maxc - minc)
  const rc = (maxc - r) / rangec, gc = (maxc - g) / rangec, bc = (maxc - b) / rangec
  let h: number
  if (r === maxc) h = bc - gc
  else if (g === maxc) h = 2.0 + rc - bc
  else h = 4.0 + gc - rc
  h = pyMod1(h / 6.0)
  return [h, l, s]
}
const ONE_THIRD = 1.0 / 3.0, ONE_SIXTH = 1.0 / 6.0, TWO_THIRD = 2.0 / 3.0
function _v(m1: number, m2: number, hue: number) {
  hue = pyMod1(hue)
  if (hue < ONE_SIXTH) return m1 + (m2 - m1) * hue * 6.0
  if (hue < 0.5) return m2
  if (hue < TWO_THIRD) return m1 + (m2 - m1) * (TWO_THIRD - hue) * 6.0
  return m1
}
export function hls_to_rgb(h: number, l: number, s: number): [number, number, number] {
  if (s === 0.0) return [l, l, l]
  const m2 = l <= 0.5 ? l * (1.0 + s) : l + s - (l * s)
  const m1 = 2.0 * l - m2
  return [_v(m1, m2, h + ONE_THIRD), _v(m1, m2, h), _v(m1, m2, h - ONE_THIRD)]
}

export function color(value: XlColor | null | undefined, theme: string[]): string | null {
  if (!value) return null
  let rgb: string | null = null
  if (value.type === 'rgb' && typeof value.rgb === 'string') rgb = value.rgb.slice(-6)
  if (value.type === 'indexed' && value.indexed !== null && 0 <= value.indexed && value.indexed < COLOR_INDEX.length) rgb = COLOR_INDEX[value.indexed].slice(-6)
  if (value.type === 'theme') rgb = value.theme !== null && 0 <= value.theme && value.theme < theme.length ? theme[value.theme] : null
  if (!rgb) return null
  const tint = value.tint || 0
  if (tint) {
    const [red, green, blue] = [0, 2, 4].map(i => parseInt(rgb!.slice(i, i + 2), 16) / 255)
    let [hue, light, saturation] = rgb_to_hls(red, green, blue)
    light = tint < 0 ? light * (1 + tint) : light * (1 - tint) + tint
    rgb = hls_to_rgb(hue, light, saturation).map(c => pyRound(c * 255).toString(16).toUpperCase().padStart(2, '0')).join('')
  }
  return '#' + rgb
}

const DEFAULT_FONT: XlFont = { name: null, sz: null, bold: null, italic: null, underline: null, color: null }
const DEFAULT_FILL: XlFill = { kind: 'pattern', patternType: null, fgColor: { type: 'rgb', rgb: '00000000', indexed: null, theme: null, tint: 0 } }
const DEFAULT_ALIGNMENT: XlAlignment = { horizontal: null, vertical: null, wrap_text: null }
const DEFAULT_BORDER: XlBorder = { left: null, right: null, top: null, bottom: null }

export function cell_style(cell: Pick<XlCell, 'value' | 'font' | 'fill' | 'alignment' | 'border'>, theme: string[]): Record<string, string | number> {
  const font = cell.font ?? DEFAULT_FONT, fill = cell.fill ?? DEFAULT_FILL
  const alignment = cell.alignment ?? DEFAULT_ALIGNMENT, border = cell.border ?? DEFAULT_BORDER
  const v = cell.value
  const result: Record<string, string | number> = {
    fontWeight: font.bold ? '700' : '400', fontStyle: font.italic ? 'italic' : 'normal',
    fontFamily: font.name || 'Arial',
    fontSize: Math.min(40, Math.max(8, Number(font.sz || 11))) * 4 / 3,
    textAlign: alignment.horizontal && ['left', 'center', 'right', 'justify'].includes(alignment.horizontal) ? alignment.horizontal
      : (typeof v === 'boolean' ? 'center' : isNumberLike(v) ? 'right' : 'left'),
    verticalAlign: alignment.vertical && ['top', 'center', 'bottom'].includes(alignment.vertical) ? alignment.vertical : 'middle',
    whiteSpace: alignment.wrap_text ? 'pre-wrap' : 'pre',
    color: color(font.color, theme) || '#111111',
  }
  if (result.verticalAlign === 'center') result.verticalAlign = 'middle'
  // A gradient fill has no patternType: openpyxl raises AttributeError here.
  if (fill.kind === 'gradient') throw new TypeError("'GradientFill' object has no attribute 'patternType'")
  if (fill.patternType === 'solid') result.backgroundColor = color(fill.fgColor, theme) || '#ffffff'
  if (font.underline) result.textDecoration = 'underline'
  for (const side of ['top', 'right', 'bottom', 'left'] as const) {
    const edge = border[side]
    if (edge && edge.style) {
      const st = edge.style
      const kind = st.toLowerCase().includes('dash') ? 'dashed' : st === 'dotted' ? 'dotted' : st === 'double' ? 'double' : 'solid'
      const width = ['medium', 'thick', 'double'].includes(st) ? 2 : 1
      result['border' + side[0].toUpperCase() + side.slice(1)] = `${width}px ${kind} ${color(edge.color, theme) || '#333333'}`
    }
  }
  return result
}

const DRAWING_NS_THEME = ['FFFFFF', '000000', 'EEECE1', '1F497D', '4F81BD', 'C0504D', '9BBB59', '8064A2', '4BACC6', 'F79646', '0000FF', '800080']
const THEME_NAMES = ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink']

/** Python float() of an XML attribute ('12', '8.43', ' 5 ', '1e1'). */
const pyFloat = (s: string) => { const n = Number(s.trim()); if (s.trim() === '' || Number.isNaN(n) && !/^\s*[-+]?nan\s*$/i.test(s)) throw new RangeError(`could not convert string to float: '${s}'`); return n }

export async function formatted_preview(content: Buffer) {
  const workbook = await load_workbook(content, { data_only: false })
  try {
    const theme = [...DRAWING_NS_THEME]
    if (workbook.loaded_theme) {
      const palette = findDeep(parseXml(workbook.loaded_theme), 'clrScheme')
      if (palette) {
        THEME_NAMES.forEach((name, index) => {
          const entry = find(palette, name)
          if (entry && entry.children.length) theme[index] = entry.children[0].attrs.lastClr ?? entry.children[0].attrs.val ?? theme[index]
        })
      }
    }
    const output: any[] = []
    const archive = await JSZip.loadAsync(content)
    for (const sheet of workbook.worksheets) {
      if (sheet.sheet_state !== 'visible') continue
      if (output.length >= 5) break
      const heights: Record<string, number> = {}, widths: Record<string, number> = {}, merges: number[][] = []
      let max_row = 1, max_column = 1
      const source = await archive.file(sheet._worksheet_path)!.async('string')
      for (const element of iterElements(source, new Set(['row', 'c', 'col', 'mergeCell']))) {
        const name = element.name
        if (name === 'row') {
          const row = parseInt(element.attrs.r ?? '1', 10); max_row = Math.max(max_row, row)
          if (row <= MAX_ROWS && 'ht' in element.attrs) heights[String(row - 1)] = Math.min(600, Math.max(16, pyFloat(element.attrs.ht) * 4 / 3))
        } else if (name === 'c') {
          const address = element.attrs.r ?? 'A1'
          const letters = Array.from(address).filter(c => /\p{L}/u.test(c)).join('')
          max_column = Math.max(max_column, column_index_from_string(letters || 'A'))
        } else if (name === 'col') {
          for (let index = parseInt(element.attrs.min, 10); index <= Math.min(MAX_COLUMNS, parseInt(element.attrs.max, 10)); index++) {
            widths[String(index - 1)] = Math.min(800, Math.max(20, pyFloat(element.attrs.width ?? '12') * 7 + 5))
          }
        } else if (name === 'mergeCell' && merges.length < 10000) {
          const [left, top, right, bottom] = range_boundaries(element.attrs.ref)
          if (left <= MAX_COLUMNS && top <= MAX_ROWS) {
            merges.push([top - 1, left - 1, Math.min(bottom, MAX_ROWS) - 1, Math.min(right, MAX_COLUMNS) - 1])
            max_row = Math.max(max_row, bottom); max_column = Math.max(max_column, right)
          }
        }
      }
      const row_count = Math.min(MAX_ROWS, max_row), column_count = Math.min(MAX_COLUMNS, max_column)
      sheet.reset_dimensions()
      const rows: string[][] = [], style_ids: number[][] = [], styles: Record<string, string | number>[] = []
      const lookup = new Map<string, number>()
      for (const source_row of sheet.iter_rows({ max_row: row_count, max_col: column_count })) {
        const values: string[] = [], ids: number[] = []
        for (const cell of source_row) {
          values.push(display_value(cell))
          const v = cell.value
          const key = `${cell._style_id ?? 0}|${typeof v === 'boolean' ? 'bool' : typeof v === 'bigint' || typeof v === 'number' || v instanceof XlDate || v instanceof XlDateTime ? 'number' : 'text'}`
          if (!lookup.has(key)) { lookup.set(key, styles.length); styles.push(cell_style(cell, theme)) }
          ids.push(lookup.get(key)!)
        }
        rows.push(values); style_ids.push(ids)
      }
      output.push({
        name: sheet.title, rows, style_ids, styles, merges,
        column_widths: Array.from({ length: column_count }, (_, c) => widths[String(c)] ?? 89),
        row_heights: heights, truncated: max_row > MAX_ROWS || max_column > MAX_COLUMNS,
      })
    }
    return {
      schema_version: 3, sheets: output, limited: workbook.worksheets.length > 5,
      notice: 'Màu, ô gộp và bố cục lấy từ file gốc. Công thức giữ dạng chữ, không tính lại.',
    }
  } finally {
    workbook.close()
  }
}
