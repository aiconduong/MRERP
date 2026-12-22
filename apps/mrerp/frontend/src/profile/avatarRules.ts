// ADR-0179: the avatar rules in one place. The server checks SIDE again (people_domain/avatars.ts AVATAR_SIDE).
export const SIDE = 400
export const MAX_MB = 10
export const TYPES = ['image/jpeg', 'image/png', 'image/webp']
export const RULES = [
  `JPG, PNG hoặc WebP, tối đa ${MAX_MB} MB, cạnh ngắn từ ${SIDE} px.`,
  'Ảnh thật của bạn, một người, thấy rõ mặt.',
  'Không dùng ảnh người khác, logo, chữ, mã QR hay ảnh phản cảm.',
  'HCNS gỡ ảnh sai quy định và ghi lý do.',
]

/** What is wrong with a picked file before it is opened; '' = fine. */
export function fileProblem(file: { type: string; size: number }): string {
  if (!TYPES.includes(file.type)) return 'Chỉ nhận ảnh JPG, PNG hoặc WebP.'
  if (file.size > MAX_MB * 1024 * 1024) return `Ảnh tối đa ${MAX_MB} MB.`
  return ''
}
export function sizeProblem(width: number, height: number): string {
  return Math.min(width, height) < SIDE ? `Ảnh ${width} × ${height} quá nhỏ. Cạnh ngắn cần từ ${SIDE} px.` : ''
}

export type Quality = { level: 'ok' | 'warn' | 'stop'; text: string }
/** Reads the cropped square: too dark, too bright or one flat colour is refused; a blurry one is only warned about. */
export function photoQuality(pixels: Uint8ClampedArray, side: number): Quality {
  const light = new Float32Array(side * side)
  let sum = 0
  for (let i = 0; i < light.length; i++) { light[i] = 0.299 * pixels[i * 4] + 0.587 * pixels[i * 4 + 1] + 0.114 * pixels[i * 4 + 2]; sum += light[i] }
  const mean = sum / light.length
  let spread = 0
  for (const value of light) spread += (value - mean) ** 2
  spread = Math.sqrt(spread / light.length)
  if (mean < 35) return { level: 'stop', text: 'Ảnh quá tối. Chọn ảnh sáng hơn.' }
  if (mean > 245) return { level: 'stop', text: 'Ảnh quá sáng. Chọn ảnh khác.' }
  if (spread < 8) return { level: 'stop', text: 'Ảnh gần như một màu, không thấy mặt.' }
  // Variance of the Laplacian: edges are weak everywhere in a blurry photo.
  let edges = 0, squares = 0, n = 0
  for (let y = 1; y < side - 1; y++) for (let x = 1; x < side - 1; x++) {
    const i = y * side + x
    const v = light[i - 1] + light[i + 1] + light[i - side] + light[i + side] - 4 * light[i]
    edges += v; squares += v * v; n++
  }
  if (squares / n - (edges / n) ** 2 < 12) return { level: 'warn', text: 'Ảnh hơi mờ. Nên chọn ảnh nét hơn.' }
  if (mean < 60) return { level: 'warn', text: 'Ảnh hơi tối. Nên chọn ảnh sáng hơn.' }
  return { level: 'ok', text: 'Ảnh rõ.' }
}
