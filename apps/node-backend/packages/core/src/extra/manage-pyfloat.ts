// rest_framework.utils.encoders.JSONEncoder writes a decimal.Decimal placed directly in Response data as
// float(obj), and json.dumps prints floats with repr(): 350000.0, 1e+16, 0.0001. JSON.stringify would print
// 350000, so the number is handed to the renderer as raw JSON text (JSON.rawJSON, Node 21+).

/** repr(float(text)) */
export function pyFloatRepr(text: string | number): string {
  const x = typeof text === 'number' ? text : Number(String(text).trim())
  if (Number.isNaN(x)) return 'NaN'
  if (!Number.isFinite(x)) return x > 0 ? 'Infinity' : '-Infinity'
  if (Object.is(x, -0)) return '-0.0'
  const a = Math.abs(x)
  if (a >= 1e16 || (a !== 0 && a < 1e-4)) {
    const [m, e] = x.toExponential().split('e')
    const n = Number(e)
    return `${m}e${n < 0 ? '-' : '+'}${String(Math.abs(n)).padStart(2, '0')}`
  }
  const s = String(x)
  return /[.e]/.test(s) ? s : s + '.0'
}

/** A Decimal value (column text or number) as the JSON float DRF renders; null stays null. */
export function pyFloatJson(value: string | number | null | undefined): unknown {
  if (value === null || value === undefined) return null
  return (JSON as any).rawJSON(pyFloatRepr(value))
}
