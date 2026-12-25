import { useState } from 'react'
import { cx } from '../ui/tw'

// The faces to put in a message while writing it (user 25/12/2026: "như messenger"). They are plain characters: nothing to
// load, and every phone and computer shows its own drawing. Only ones an old Windows 10 also has.
const GROUPS: [string, string, string][] = [
  ['Mặt cười', '😀', '😀 😃 😄 😁 😆 😅 🤣 😂 🙂 🙃 😉 😊 😇 🥰 😍 🤩 😘 😗 😚 😙 😋 😛 😜 🤪 😝 🤑 🤗 🤭 🤫 🤔 🤐 🤨 😐 😑 😶 😏 😒 🙄 😬 🤥 😌 😔 😪 🤤 😴 😷 🤒 🤕 🤢 🤮 🤧 🥵 🥶 🥴 😵 🤯 🤠 🥳 😎 🤓 🧐 😕 😟 🙁 😮 😯 😲 😳 🥺 😦 😧 😨 😰 😥 😢 😭 😱 😖 😣 😞 😓 😩 😫 😤 😡 😠 🤬 😈 👿 💀 💩 🤡 👻 👽 🤖'],
  ['Tay và người', '👍', '👍 👎 👌 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ ✋ 🤚 🖐️ 🖖 👋 👏 🙌 👐 🤲 🤝 🙏 ✍️ 💅 🤳 💪 👀 🧠 👶 👧 👦 👩 👨 👵 👴 🙋 🙆 🙅 🤷 🤦 🙇 💁 🕺 💃 🏃 🚶 👑 💼'],
  ['Trái tim', '❤️', '❤️ 🧡 💛 💚 💙 💜 🖤 💔 ❣️ 💕 💞 💓 💗 💖 💘 💝 💟 💌 💋 💯 💢 💥 💫 💦 💨 💤 ✨ ⭐ 🌟 🔥 ⚡ 🎵 🎶'],
  ['Con vật, cây cỏ', '🐶', '🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🙈 🙉 🙊 🐔 🐧 🐦 🐤 🦆 🦉 🐝 🦋 🐌 🐢 🐍 🐙 🐟 🐬 🐳 🐘 🦄 🐾 🌵 🎄 🌲 🌴 🌱 🍀 🍁 🌸 🌹 🌻 🌼 🌷 💐 🌈 ☀️ ⛅ 🌧️ ❄️ ⛄ 🌙'],
  ['Đồ ăn', '🍜', '🍜 🍚 🍲 🍣 🍱 🍞 🥐 🥖 🥪 🍔 🍟 🍕 🌭 🌮 🥗 🍗 🥩 🍤 🥚 🍳 🥟 🍎 🍌 🍉 🍇 🍓 🍒 🍑 🥭 🍍 🥥 🥑 🌽 🌶️ 🍦 🍩 🍪 🎂 🍰 🍫 🍬 🍭 🍿 ☕ 🍵 🥤 🍺 🍻 🥂 🍷'],
  ['Công việc, đồ vật', '🎉', '🎉 🎊 🎁 🎈 🏆 🥇 🥈 🥉 ⚽ 🏀 🎮 🎯 🎲 🎤 🎧 🎬 💰 💵 💸 💳 📈 📉 📊 📦 🛒 🚚 🚀 ✈️ 🚗 🛵 🏠 🏢 📱 💻 ⌨️ 📷 📞 📅 📌 📎 📝 📚 🔍 🔒 🔑 💡 🔔 ⏰ ⏳ ✅ ❌ ❓ ❗ ⚠️ 🚫 🆗 🆕 🔴 🟢 ⬆️ ⬇️ ➡️ ⬅️'],
]
const KEY = 'mrerp.emoji'
const recent = (): string[] => { try { const got: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(got) ? got.filter((x): x is string => typeof x === 'string').slice(0, 16) : [] } catch { return [] } }

/** Up to three faces and nothing else: shown big, without a bubble. */
export function onlyFaces(text: string): boolean {
  const t = text.replace(/\s/g, '')
  if (!t || t.length > 40 || !/^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\u200d|\ufe0f)+$/u.test(t)) return false
  return typeof Intl.Segmenter === 'function' ? [...new Intl.Segmenter('vi', { granularity: 'grapheme' }).segment(t)].length <= 3 : t.length <= 6
}

export function EmojiPicker({ onPick }: { onPick: (face: string) => void }) {
  const [used] = useState(recent), [tab, setTab] = useState(used.length ? 'Hay dùng' : GROUPS[0][0])
  const tabs: [string, string][] = [...used.length ? [['Hay dùng', '🕘'] as [string, string]] : [], ...GROUPS.map(([name, face]): [string, string] => [name, face])]
  const faces = tab === 'Hay dùng' ? used : GROUPS.find(g => g[0] === tab)![2].split(' ')
  const pick = (face: string) => { try { localStorage.setItem(KEY, JSON.stringify([face, ...recent().filter(x => x !== face)].slice(0, 16))) } catch { /* the list of the last ones is only a convenience */ } onPick(face) }
  return <>
    <div role="group" aria-label="Nhóm biểu tượng" className="mb-1.5 flex gap-0.5 border-b border-line pb-1.5">{tabs.map(([name, face]) => <button key={name} type="button" role="menuitemradio" aria-checked={name === tab} aria-label={name} title={name} onClick={() => setTab(name)}
      className={cx('grid h-9 min-w-0 flex-1 cursor-pointer place-items-center rounded-lg! border-0 p-0 text-[20px]! leading-none transition-colors focus-visible:shadow-ring focus-visible:outline-none', name === tab ? 'bg-primary-transparent' : 'bg-transparent hover:bg-surface-2')}>{face}</button>)}</div>
    <div className="grid h-[min(248px,40dvh)] auto-rows-min grid-cols-8 overflow-y-auto">{faces.map(face => <button key={face} type="button" role="menuitem" aria-label={`Chèn ${face}`} onClick={() => pick(face)}
      className="grid aspect-square cursor-pointer place-items-center rounded-lg! border-0 bg-transparent p-0 text-[27px]! leading-none transition-colors hover:bg-surface-2 focus-visible:shadow-ring focus-visible:outline-none">{face}</button>)}</div>
  </>
}
