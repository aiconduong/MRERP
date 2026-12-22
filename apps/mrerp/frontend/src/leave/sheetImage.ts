// Bảng công "Xuất" (18/12/2026): draws the sheet of a week or a month onto a canvas for the PNG download.
// Drawn by hand (no DOM screenshot), so the picture is the same on every screen size and never cut by scrolling.
import { MARKS, autoTotals, sheetTotals, type SheetDay, type SheetRow, type Totals } from './sheetTotals'

const INK = '#111827', INK2 = '#4b5563', INK3 = '#9ca3af', LINE = '#e5e7eb', HEAD = '#f3f4f6'
const TONE: [RegExp, string][] = [[/red-800/, '#991b1b'], [/red-700/, '#b91c1c'], [/red-600/, '#dc2626'], [/amber-700/, '#b45309'],
  [/violet-700/, '#6d28d9'], [/sky-700/, '#0369a1'], [/ink-2/, INK2]]
const markColor = (m: string) => TONE.find(([re]) => re.test(MARKS[m]?.tone ?? ''))?.[1] ?? INK
const markFill = (m: string) => (m === 'KP' ? '#fecaca' : m === '?' ? '#fee2e2' : m === 'L' ? '#e0f2fe' : null)
export const WD = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7']
export const COLS: [keyof Totals, string][] = [['official', 'Công CT'], ['probation', 'Thử việc'], ['leave', 'Phép'], ['holiday', 'Lễ'], ['total', 'Tổng'],
  ['late', 'Muộn'], ['early', 'Sớm'], ['np', 'M/S KP'], ['off', 'Nghỉ'], ['off_np', 'Nghỉ KP']]
export const num = (n: number) => (n ? String(Math.round(n * 10) / 10).replace('.', ',') : '')

export type SheetImage = { title: string; subtitle: string; days: SheetDay[]; rows: SheetRow[]; cutoff: string; today: string; stamp: string }
/** Totals of a row over the days drawn: the whole month shows what Bảng công shows (HR's typed totals win), a week is counted from its days. */
export const spanTotals = (r: SheetRow, days: SheetDay[], all: number, cutoff: string, today: string) => days.length === all ? sheetTotals(r, days, cutoff, today) : autoTotals(r, days, cutoff, today)

export function drawSheet({ title, subtitle, days, rows, cutoff, today, stamp }: SheetImage, all: number, scale = 2): HTMLCanvasElement {
  const week = days.length <= 7
  const dayW = week ? 46 : 28, rowH = 26, pad = 24, headH = 40, top = 74
  const fixed: [string, number][] = [['#', 30], ['Mã', 64], ['Họ và tên', week ? 190 : 168], ['Team', 92]]
  const fixedW = fixed.reduce((s, [, w]) => s + w, 0), sumW = 50
  const width = pad * 2 + fixedW + days.length * dayW + COLS.length * sumW
  const height = top + headH + rows.length * rowH + 64
  const c = document.createElement('canvas'); c.width = width * scale; c.height = height * scale
  const g = c.getContext('2d')!; g.scale(scale, scale)
  const font = (w: number, s: number) => `${w} ${s}px Inter, "Segoe UI", Roboto, system-ui, sans-serif`
  g.fillStyle = '#fff'; g.fillRect(0, 0, width, height)
  g.fillStyle = INK; g.font = font(700, 18); g.textBaseline = 'alphabetic'; g.fillText(title, pad, 34)
  g.fillStyle = INK2; g.font = font(400, 12); g.fillText(subtitle, pad, 54)

  const line = (x1: number, y1: number, x2: number, y2: number) => { g.beginPath(); g.moveTo(x1 + 0.5, y1 + 0.5); g.lineTo(x2 + 0.5, y2 + 0.5); g.stroke() }
  const text = (s: string, x: number, w: number, y: number, align: 'left' | 'center' = 'center') => {
    g.textAlign = align; g.fillText(s, align === 'center' ? x + w / 2 : x + 6, y)
  }
  // header
  const tableW = width - pad * 2
  g.fillStyle = HEAD; g.fillRect(pad, top, tableW, headH)
  g.textBaseline = 'middle'; g.fillStyle = INK2
  let x = pad
  for (const [label, w] of fixed) { g.font = font(600, 11); text(label, x, w, top + headH / 2, label === 'Họ và tên' || label === 'Team' ? 'left' : 'center'); x += w }
  for (const d of days) {
    if (d.weekday === 0) { g.fillStyle = '#e5e7eb'; g.fillRect(x, top, dayW, headH + rows.length * rowH) }
    g.fillStyle = d.weekday === 0 ? INK3 : INK; g.font = font(700, 12); text(String(Number(d.date.slice(8))), x, dayW, top + 14)
    g.fillStyle = d.weekday === 0 ? INK3 : INK2; g.font = font(500, 10); text(WD[d.weekday], x, dayW, top + 29)
    x += dayW
  }
  for (const [, label] of COLS) { g.fillStyle = /KP/.test(label) ? '#b91c1c' : INK2; g.font = font(600, 10.5); text(label, x, sumW, top + headH / 2); x += sumW }

  // rows
  rows.forEach((r, i) => {
    const y = top + headH + i * rowH, mid = y + rowH / 2
    if (i % 2) { g.fillStyle = '#fafafa'; g.fillRect(pad, y, fixedW, rowH) }
    let cx = pad
    g.fillStyle = INK3; g.font = font(400, 11); text(String(i + 1), cx, 30, mid); cx += 30
    g.fillStyle = INK2; g.font = font(500, 11); text(r.code, cx, 64, mid); cx += 64
    g.fillStyle = INK; g.font = font(600, 12); text(r.name, cx, fixed[2][1], mid, 'left'); cx += fixed[2][1]
    g.fillStyle = INK2; g.font = font(400, 11); text(r.team, cx, 92, mid, 'left'); cx += 92
    for (const d of days) {
      const m = r.cells[d.date]?.mark ?? ''
      const fill = markFill(m); if (fill) { g.fillStyle = fill; g.fillRect(cx + 1, y + 1, dayW - 1, rowH - 1) }
      if (m) { g.fillStyle = markColor(m); g.font = font(/font-(semibold|bold|extrabold)/.test(MARKS[m]?.tone ?? '') ? 700 : 500, m.length > 2 ? 10 : 12); text(m, cx, dayW, mid) }
      cx += dayW
    }
    const t = spanTotals(r, days, all, cutoff, today)
    for (const [k] of COLS) {
      const v = t[k]; g.fillStyle = (k === 'np' || k === 'off_np') && v ? '#b91c1c' : k === 'total' ? INK : INK2
      g.font = font(k === 'total' ? 700 : 500, 12); text(num(v), cx, sumW, mid); cx += sumW
    }
  })
  // grid
  g.strokeStyle = LINE; g.lineWidth = 1
  const bottom = top + headH + rows.length * rowH
  for (let i = 0; i <= rows.length; i++) line(pad, top + headH + i * rowH, pad + tableW, top + headH + i * rowH)
  line(pad, top, pad + tableW, top)
  x = pad; const vx = [x]
  for (const [, w] of fixed) vx.push(x += w)
  for (let i = 0; i < days.length; i++) vx.push(x += dayW)
  for (let i = 0; i < COLS.length; i++) vx.push(x += sumW)
  for (const v of vx) line(v, top, v, bottom)
  g.strokeStyle = '#9ca3af'; line(pad + fixedW + days.length * dayW, top, pad + fixedW + days.length * dayW, bottom)

  // legend + stamp
  g.textBaseline = 'alphabetic'; g.textAlign = 'left'; g.font = font(400, 11)
  let lx = pad; const ly = bottom + 26
  for (const m of ['x', 'm', 'mk', 's', 'sk', 'P', 'KP', 'L', 'tv', '?']) {
    g.fillStyle = markColor(m); g.font = font(700, 11); g.fillText(m, lx, ly); lx += g.measureText(m).width + 4
    g.fillStyle = INK2; g.font = font(400, 11); const l = MARKS[m].label; g.fillText(l, lx, ly); lx += g.measureText(l).width + 14
  }
  g.fillStyle = INK3; g.textAlign = 'right'; g.fillText(stamp, width - pad, ly + 20)
  return c
}

/** Mon–Sun weeks of a month, cut to the month (01–06/12, 07–13/12…). */
export function monthWeeks(days: SheetDay[]) {
  const weeks: { key: string; label: string; days: SheetDay[] }[] = []
  for (const d of days) {
    if (!weeks.length || d.weekday === 1) weeks.push({ key: d.date, label: '', days: [] })
    weeks[weeks.length - 1].days.push(d)
  }
  const dm = (s: string) => `${Number(s.slice(8))}/${Number(s.slice(5, 7))}`
  weeks.forEach((w, i) => { w.label = `Tuần ${i + 1} · ${dm(w.days[0].date)} – ${dm(w.days[w.days.length - 1].date)}` })
  return weeks
}
