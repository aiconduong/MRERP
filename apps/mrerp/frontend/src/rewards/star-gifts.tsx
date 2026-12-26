import { useId } from 'react'

// User 25/12/2026: stars go out as gifts with an effect (TikTok style). Any number of stars can be given; the gift is the
// biggest one that number reaches, so nothing new is stored and gifts given before get their picture too.
import { request } from '../api'

export type GiftKind = 'rose' | 'heart' | 'box' | 'crown' | 'rocket'
/** `kind`: the drawn picture and how the gift moves. `picture`: a gift made by the company (user 26/12/2026) brings its own. */
export type StarGift = { id: string; stars: number; kind: GiftKind; name: string; picture?: string }
const drawn: StarGift[] = [
  { id: 'rose', stars: 1, kind: 'rose', name: 'Hoa hồng' },
  { id: 'heart', stars: 5, kind: 'heart', name: 'Trái tim' },
  { id: 'box', stars: 10, kind: 'box', name: 'Hộp quà' },
  { id: 'crown', stars: 20, kind: 'crown', name: 'Vương miện' },
  { id: 'rocket', stars: 50, kind: 'rocket', name: 'Tên lửa' },
]
export const MOVES: Record<GiftKind, string> = { rose: 'Cánh hoa rơi', heart: 'Tim bay lên', box: 'Mở hộp, pháo giấy', crown: 'Mưa vàng', rocket: 'Phóng lên, pháo hoa' }
/** A live binding: the gifts the company made are added once they are loaded. Two gifts never share a number of stars. */
export let starGifts: StarGift[] = drawn
export function setStarGifts(made: StarGift[]) { starGifts = [...drawn.filter(d => !made.some(m => m.stars === d.stars)), ...made].sort((a, b) => a.stars - b.stars) }
/** The gifts the company made (user 26/12/2026). A failure leaves the five drawn gifts. */
export async function loadStarGifts() {
  const made = await request<{ uuid: string; name: string; stars: number; kind: GiftKind; picture_url: string }[]>('/api/v1/rewards/gift-kinds/')
  if (Array.isArray(made)) setStarGifts(made.filter(g => g && typeof g.name === 'string' && g.stars > 0 && g.kind in MOVES).map(g => ({ id: g.uuid, name: g.name, stars: g.stars, kind: g.kind, picture: g.picture_url })))
}
export const isDrawn = (gift: StarGift) => drawn.includes(gift)
export const giftOf = (amount: number): StarGift => starGifts.findLast(g => amount >= g.stars) ?? starGifts[0]
/** From 20 stars a gift is a big one: the whole company sees the person honoured. */
export const BIG = 20
export const vnd = (stars: number, perStar = 1000) => `${(stars * perStar).toLocaleString('vi-VN')}đ`

export function GiftPic({ gift, size = 48, className }: { gift: StarGift; size?: number; className?: string }) {
  return gift.picture ? <img src={gift.picture} alt="" width={size} height={size} draggable={false} className={className} style={{ width: size, height: size, objectFit: 'contain' }}/> : <GiftArt kind={gift.kind} size={size} className={className}/>
}

/** The gift picture: drawn, so it stays sharp from 24px in a list to 260px in the effect. */
export function GiftArt({ kind, size = 48, className }: { kind: GiftKind; size?: number; className?: string }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, ''), g = (name: string) => `${id}${name}`, u = (name: string) => `url(#${id}${name})`
  const line = (name: string, stops: [number, string][], v = true) => <linearGradient id={g(name)} x1="0" y1="0" x2={v ? '0' : '1'} y2={v ? '1' : '0'}>{stops.map(([o, c]) => <stop key={o} offset={o} stopColor={c}/>)}</linearGradient>
  return <svg width={size} height={size} viewBox="0 0 120 120" className={className} aria-hidden="true">
    {kind === 'rose' && <>
      <defs>{line('a', [[0, '#ff6b81'], [1, '#c4122f']])}{line('b', [[0, '#e11d48'], [1, '#8a0b24']])}{line('c', [[0, '#ff93a4'], [1, '#e0244a']])}{line('s', [[0, '#3fae5a'], [1, '#1d7a3a']])}</defs>
      <path d="M59 70c2 16 1 30-3 44" fill="none" stroke={u('s')} strokeWidth="5" strokeLinecap="round"/>
      <path d="M60 94c6-14 20-18 32-14-4 13-18 20-32 14Z" fill={u('s')}/><path d="M58 104C52 92 40 88 28 91c4 12 17 18 30 13Z" fill="#2c9449"/>
      <path d="M60 94c10-4 19-8 28-12M58 104c-9-4-17-8-26-11" fill="none" stroke="#14602c" strokeWidth="1.4" strokeLinecap="round" opacity=".55"/>
      <path d="M34 42C30 20 48 6 61 12c14-6 31 8 26 30-6 14-47 14-53 0Z" fill={u('b')}/>
      <path d="M60 79C30 80 19 58 26 34c13-3 26 3 34 14 8-11 21-17 34-14 7 24-4 46-34 45Z" fill={u('a')}/>
      <path d="M40 34c-1 24 9 36 20 38 11-2 21-14 20-38-8 9-32 9-40 0Z" fill={u('c')}/>
      <path d="M44 31c0-12 10-18 18-15 10 2 14 10 12 17-5 9-25 9-30-2Z" fill={u('b')}/>
      <path d="M50 30c1-7 8-10 13-7 5 2 6 8 2 11-4 2-8 0-8-4" fill="none" stroke="#ff9aab" strokeWidth="2.6" strokeLinecap="round"/>
      <path d="M31 40c-2 14 4 26 15 31M89 40c2 14-4 26-15 31" fill="none" stroke="#ffc2cb" strokeWidth="2" strokeLinecap="round" opacity=".6"/>
    </>}
    {kind === 'heart' && <>
      <defs><radialGradient id={g('a')} cx=".34" cy=".26" r=".9"><stop offset="0" stopColor="#ffb3cb"/><stop offset=".38" stopColor="#ff4f87"/><stop offset="1" stopColor="#c20d55"/></radialGradient></defs>
      <path d="M60 106C24 80 10 62 10 42 10 25 23 13 38 13c9 0 17 5 22 13 5-8 13-13 22-13 15 0 28 12 28 29 0 20-14 38-50 64Z" fill={u('a')}/>
      <path d="M22 41c0-10 7-17 16-17" fill="none" stroke="#fff" strokeWidth="6" strokeLinecap="round" opacity=".75"/><circle cx="24" cy="53" r="3" fill="#fff" opacity=".7"/>
      <path d="M103 48c-3 13-14 27-34 43" fill="none" stroke="#ff8fb5" strokeWidth="3.5" strokeLinecap="round" opacity=".5"/>
    </>}
    {kind === 'box' && <>
      <defs>{line('a', [[0, '#8b5cf6'], [1, '#5b21b6']])}{line('l', [[0, '#a78bfa'], [1, '#7c3aed']])}{line('r', [[0, '#ffe08a'], [1, '#f0a500']])}</defs>
      <path d="M20 56h80v42a8 8 0 0 1-8 8H28a8 8 0 0 1-8-8Z" fill={u('a')}/><path d="M20 56h80v7H20Z" fill="#3b0f86" opacity=".45"/><path d="M52 56h16v50H52Z" fill={u('r')}/>
      <g className="gift-lid"><path d="M58 38C40 40 28 32 31 21c3-10 19-8 29 15Z" fill={u('r')}/><path d="M62 38c18 2 30-6 27-17-3-10-19-8-29 15Z" fill="#f5b51f"/><path d="M55 34c-8 0-15-4-15-9 1-4 9-2 15 9ZM65 34c8 0 15-4 15-9-1-4-9-2-15 9Z" fill="#a86400" opacity=".45"/>
        <rect x="14" y="36" width="92" height="22" rx="6" fill={u('l')}/><path d="M51 36h18v22H51Z" fill={u('r')}/><rect x="53" y="29" width="14" height="12" rx="5" fill="#ffd45c"/><path d="M20 40.500h26" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" opacity=".5"/></g>
    </>}
    {kind === 'crown' && <>
      <defs>{line('a', [[0, '#fff0a8'], [.45, '#ffc933'], [1, '#d98200']])}{line('b', [[0, '#ffd95c'], [1, '#c27200']])}</defs>
      <path d="M16 34 38 58 60 18l22 40 22-24-9 56H25Z" fill={u('a')} stroke="#b86b00" strokeWidth="1.6" strokeLinejoin="round"/>
      <path d="M24 84h72v14a5 5 0 0 1-5 5H29a5 5 0 0 1-5-5Z" fill={u('b')} stroke="#b86b00" strokeWidth="1.6"/>
      <circle cx="16" cy="32" r="6.500" fill="#ff5d7a"/><circle cx="60" cy="16" r="7.500" fill="#4cc3ff"/><circle cx="104" cy="32" r="6.500" fill="#ff5d7a"/>
      <path d="m60 56 9 11-9 12-9-12Z" fill="#ff3d68"/><path d="m60 56 9 11H51Z" fill="#ff8fa6"/><circle cx="40" cy="93" r="4" fill="#4cc3ff"/><circle cx="60" cy="93" r="4" fill="#7ee08a"/><circle cx="80" cy="93" r="4" fill="#4cc3ff"/>
      <path d="m27 46 4 32M58 30 48 52" stroke="#fff" strokeWidth="3" strokeLinecap="round" opacity=".65"/>
    </>}
    {kind === 'rocket' && <>
      <defs>{line('a', [[0, '#c9d3e6'], [.3, '#ffffff'], [.7, '#eef2fa'], [1, '#9fb0cd']], false)}{line('r', [[0, '#ff7a6b'], [1, '#d21f3c']])}{line('f', [[0, '#fff3b0'], [.35, '#ffb020'], [1, '#ff3d1f']])}<radialGradient id={g('w')} cx=".35" cy=".3" r=".9"><stop offset="0" stopColor="#d6f3ff"/><stop offset="1" stopColor="#1c86d1"/></radialGradient></defs>
      <g className="gift-flame"><path d="M49 88c-6 13 4 22 11 30 7-8 17-17 11-30Z" fill={u('f')}/><path d="M55 88c-3 8 2 13 5 18 3-5 8-10 5-18Z" fill="#fffbe0"/></g>
      <path d="M41 58C27 66 21 80 23 97l20-12ZM79 58c14 8 20 22 18 39L77 85Z" fill={u('r')}/>
      <path d="M46 80h28l-4 10H50Z" fill="#46536b"/>
      <path d="M60 5c19 16 26 43 20 77H40C34 48 41 21 60 5Z" fill={u('a')}/>
      <path d="M60 5c9 8 16 18 19 30H41C44 23 51 13 60 5Z" fill={u('r')}/>
      <circle cx="60" cy="53" r="12" fill="#33415c"/><circle cx="60" cy="53" r="8.500" fill={u('w')}/><path d="M55 50c1-2 3-3 5-3" stroke="#fff" strokeWidth="2.200" strokeLinecap="round" fill="none"/>
      <path d="M57 72h6v24l-3 6-3-6Z" fill="#c01c38"/><path d="M47 44c-1 10-1 20 0 32" stroke="#fff" strokeWidth="3" strokeLinecap="round" opacity=".8"/>
    </>}
  </svg>
}
