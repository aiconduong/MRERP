// ADR-0199: how a conversation looks. The server keeps the names; the colours, wallpapers and fonts live here.
import type { CSSProperties } from 'react'
import { Avatar } from '../ui/kit'
import { AppIcon } from '../components/AppIcon'
import { cx } from '../ui/tw'
import type { Conversation, Look } from './api'
import { SCENES } from './wallpapers'

export const initials = (name: string) => name.split(' ').filter(Boolean).slice(-2).map(w => w[0]).join('').toUpperCase()

/** Each one carries white text at 4.5:1 or better. '' is the app's own colour. */
export const COLORS: [string, string, string][] = [['', 'Mặc định', 'var(--color-primary)'], ['blue', 'Xanh dương', '#175CD3'], ['violet', 'Tím', '#6938EF'], ['pink', 'Hồng', '#C11574'], ['red', 'Đỏ', '#C01048'], ['orange', 'Cam', '#B93815'], ['green', 'Xanh lá', '#067647'], ['slate', 'Xám', '#475467']]
const tint = (color: string, percent: number, on = 'var(--color-surface)') => `color-mix(in srgb, ${color} ${percent}%, ${on})`
const T = 'var(--chat-tone)', BASE = tint(T, 5)
export const WALLPAPERS: [string, string, string][] = [
  ['', 'Trơn', ''],
  ['dots', 'Chấm bi', `radial-gradient(${tint(T, 26, 'transparent')} 1.4px, transparent 1.6px) 0 0 / 18px 18px, ${BASE}`],
  ['grid', 'Kẻ ô', `linear-gradient(${tint(T, 12, 'transparent')} 1px, transparent 1px) 0 0 / 24px 24px, linear-gradient(90deg, ${tint(T, 12, 'transparent')} 1px, transparent 1px) 0 0 / 24px 24px, ${BASE}`],
  ['waves', 'Gợn sóng', `repeating-radial-gradient(circle at 0 100%, transparent 0 22px, ${tint(T, 15, 'transparent')} 23px 24px), ${BASE}`],
  ['sunrise', 'Bình minh', `linear-gradient(160deg, ${tint('#FDB022', 34)}, ${tint('#F63D68', 22)})`],
  ['mint', 'Bạc hà', `linear-gradient(160deg, ${tint('#2ED3B7', 30)}, ${tint('#53B1FD', 24)})`],
  ['lilac', 'Oải hương', `linear-gradient(160deg, ${tint('#9B8AFB', 32)}, ${tint('#F670C7', 20)})`],
  ['paper', 'Giấy', tint('#B54708', 9)],
]
/** What can be chosen: the drawn ones and the soft colours. The other plain ones still show where a conversation has them. */
export const CHOICES: [string, string][] = [['', 'Trơn'], ...SCENES.map((s): [string, string] => [s.id, s.label]), ['sunrise', 'Bình minh'], ['mint', 'Bạc hà'], ['lilac', 'Oải hương']]
/** Fonts every computer and phone already has, all with Vietnamese. */
export const FONTS: [string, string, string][] = [['', 'Mặc định', 'inherit'], ['serif', 'Có chân', "Georgia, 'Noto Serif', 'Times New Roman', serif"], ['wide', 'Nét rộng', 'Verdana, Tahoma, Geneva, sans-serif'], ['mono', 'Máy chữ', "Consolas, 'Roboto Mono', Menlo, monospace"]]

export function lookStyle(l: Look): CSSProperties {
  const picture = SCENES.find(s => s.id === l.wallpaper), wall = picture?.css ?? WALLPAPERS.find(w => w[0] === l.wallpaper)?.[2], font = FONTS.find(f => f[0] === l.font)?.[2]
  return { '--chat-tone': COLORS.find(c => c[0] === l.color)?.[2] ?? COLORS[0][2], ...(wall ? { background: wall } : {}), ...(picture ? { '--color-ink-3': picture.ink, color: picture.ink } : {}), ...(font && l.font ? { fontFamily: font } : {}) } as CSSProperties
}

export function Face({ c, size = 40 }: { c: Conversation; size?: number }) {
  if (c.kind === 'direct') return <Avatar name={initials(c.name)} seed={c.peer?.code ?? c.name} size={size} />
  if (c.kind === 'cloud' && !c.logo) return <span className="grid shrink-0 place-items-center rounded-full bg-[#0BA5EC] text-white" style={{ width: size, height: size }}><AppIcon name="cloud" size={Math.round(size * 0.52)} /></span>
  if (c.logo) return <img src={c.logo} alt="" className="shrink-0 rounded-full object-cover" style={{ width: size, height: size }} />
  return <span className={cx('grid shrink-0 place-items-center rounded-full text-white', !c.color && (c.kind === 'group' ? 'bg-[#7A5AF8]' : 'bg-primary'))} style={{ width: size, height: size, ...(c.color ? { background: COLORS.find(x => x[0] === c.color)?.[2] } : {}) }}><AppIcon name={c.kind === 'company' ? 'building' : 'people'} size={size * 0.45} /></span>
}
