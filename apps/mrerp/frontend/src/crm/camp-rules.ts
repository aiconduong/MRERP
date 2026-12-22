// ADR-0167: "Quy tắc tên camp". Reads a campaign name against a Team's rules; nothing here changes costs or names.
export type PieceKind = 'code' | 'word' | 'product' | 'date' | 'tag'
export type Piece = { id: string; kind: PieceKind; value: string; required: boolean }
export type Platform = 'google' | 'facebook'
export type Rule = { id: string; name: string; platforms: Platform[]; pieces: Piece[] }
export type Camp = { id: string; platform: Platform; name: string; person: string | null; spend: number; currency: string }
export type Part = { piece: Piece; text: string; ok: boolean }
export type NameRead = { parts: Part[]; ok: boolean; why: string; cost: number }

const LABEL: Record<PieceKind, string> = { code: 'mã Ads', word: 'chữ', product: 'sản phẩm', date: 'ngày', tag: 'nhãn' }
const isDate = (t: string) => { const m = /^(\d{1,2})[/.](\d{1,2})(?:[/.]\d{2,4})?$/.exec(t); return !!m && +m[1] >= 1 && +m[1] <= 31 && +m[2] >= 1 && +m[2] <= 12 }
const squash = (t: string) => t.toUpperCase().split(/\s+/).filter(Boolean).join(' ')
// Facebook adds this itself when a campaign is duplicated.
const copySuffix = /(\s*[-–]\s*(bản sao|copy)(\s*\d+)?)+\s*$/iu

/**
 * Split on "-". A product takes one or more parts (it may hold dashes) and a last tag takes the rest; every other
 * piece is one part. Of all ways to lay the pieces over the parts, the one with the fewest mistakes is kept.
 * `known`: CRM already recognises the person of this campaign. `codes` is null when the reader may not see codes.
 */
export function readName(name: string, rule: Rule, codes: Set<string> | null, known: boolean): NameRead {
  const raw = name.replace(copySuffix, '').split('-').filter(x => x.trim()), bits = raw.map(x => x.trim()), { pieces } = rule
  const words = new Set(pieces.filter(p => p.kind === 'word').map(p => squash(p.value)))
  type Step = { cost: number; used: string[] }
  const memo = new Map<string, Step>()
  const fits = (p: Piece, t: string) => p.kind === 'word' ? squash(t) === squash(p.value) : p.kind === 'date' ? isDate(t) : p.kind === 'product' ? !isDate(t) && !words.has(squash(t)) : true
  const walk = (i: number, at: number): Step => {
    if (i === pieces.length) return { cost: (bits.length - at) * 4, used: [] }
    const key = `${i}/${at}`, seen = memo.get(key)
    if (seen) return seen
    const p = pieces[i], left = bits.length - at
    const skip = walk(i + 1, at)
    let best: Step = { cost: skip.cost + (p.kind === 'code' ? 1000 : p.required ? 10 : 0.1), used: ['', ...skip.used] }
    const lastTag = p.kind === 'tag' && i === pieces.length - 1
    const from = lastTag ? left : 1, to = lastTag || p.kind === 'product' ? left : Math.min(1, left)
    for (let n = from; n >= 1 && n <= to; n++) {
      if (n === 1 && !fits(p, bits[at])) continue
      const rest = walk(i + 1, at + n)
      if (rest.cost < best.cost) best = { cost: rest.cost, used: [raw.slice(at, at + n).join('-').trim(), ...rest.used] }
    }
    memo.set(key, best)
    return best
  }
  const step = walk(0, 0), head = bits[0] ?? ''
  const codeOk = !!head && !/[:.,]/.test(head) && (codes?.has(squash(head)) || ((known || !codes) && !/\s/.test(head)))
  const parts = pieces.map((piece, i): Part => ({ piece, text: step.used[i], ok: piece.kind === 'code' ? codeOk : !!step.used[i] }))
  const bad = parts.find(x => !x.ok && x.piece.required)
  const extra = raw.slice(pieces.reduce((n, _, i) => n + (step.used[i] ? step.used[i].split('-').filter(x => x.trim()).length : 0), 0)).join('-').trim()
  const after = bad ? parts[parts.indexOf(bad) + 1] : undefined // "MÃ - TEST - SẢN PHẨM": the word came too early
  const why = bad?.piece.kind === 'product' && extra && after?.piece.kind === 'word' && after.ok ? `Chữ ${after.piece.value} sai chỗ` : bad ? reason(bad, name, bits) : extra ? `Thừa “${extra}” ở cuối` : ''
  return { parts, ok: !why, why, cost: step.cost + (codeOk ? 0 : 10) }
}

function reason({ piece, text }: Part, name: string, bits: string[]): string {
  if (piece.kind === 'code') return /^[\p{L}\d]{2,20}$/u.test(text) ? `Mã “${text}” không có trên ERP` : 'Không bắt đầu bằng mã Ads'
  if (piece.kind === 'word') return bits.some(b => squash(b) === squash(piece.value)) ? `Chữ ${piece.value} sai chỗ` : `Thiếu chữ ${piece.value}`
  if (piece.kind === 'date') return name.split(/[\s\-[\]()]+/).some(isDate) ? 'Ngày chưa tách riêng bằng dấu -' : 'Thiếu ngày'
  return `Thiếu ${LABEL[piece.kind]}`
}

/** Every campaign once: under the rule it passes, else under the rule it is nearest to: few mistakes, many pieces found (the first one on a tie). */
export function judge(camps: Camp[], rules: Rule[], codes: Set<string> | null): Map<string, { camp: Camp; read: NameRead }[]> {
  const result = new Map(rules.map(r => [r.id, [] as { camp: Camp; read: NameRead }[]]))
  for (const camp of camps) {
    let best: { id: string; read: NameRead; score: number } | null = null
    for (const rule of rules) {
      if (!rule.platforms.includes(camp.platform)) continue
      const read = readName(camp.name, rule, codes, !!camp.person), score = read.ok ? -Infinity : read.cost - 4 * read.parts.filter(x => x.ok && x.piece.required).length
      if (!best || score < best.score) best = { id: rule.id, read, score }
      if (read.ok) break
    }
    if (best) result.get(best.id)!.push({ camp, read: best.read })
  }
  return result
}
