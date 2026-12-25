// Tin nhắn (ADR-0194): one "conversation" for both a private chat (direct) and groups. `watch` is the only place that
// knows how news arrives, so the transport (asking every few seconds now, a held connection later) can change without
// touching the screen.
import { request } from '../api'

/** `nick`: what this person is called in this conversation (ADR-0201); '' when they go by their name. */
export type ChatPerson = { code: string; name: string; nick?: string; title?: string; working?: boolean }
/** Something sent before: a photo, a file or a link. */
export type SharedKind = 'media' | 'file' | 'link'
export type SharedItem = { message: number; at: string; sender: string; url: string; name: string; size: number }
export type ChatMember = ChatPerson & { role: 'owner' | 'member' }
export type ChatKind = 'direct' | 'group' | 'team' | 'company'
export type ChatFile = { name: string; kind: 'image' | 'file'; url: string; size: number; expired: boolean }
/** A file picked but not sent yet. */
export type Draft = { file: File; name: string; kind: 'image' | 'file'; url: string; size: number }
/** One feeling on a message: how many gave it, whether I did, and who (for the hover text). */
export type Reaction = { emoji: string; count: number; mine: boolean; names: string[] }
export type ChatMessage = { id: number; sender: ChatPerson; mine: boolean; text: string; at: string; reply_to: { id: number; name: string; text: string } | null; files: ChatFile[]; edited: boolean; recalled: boolean; can_recall: boolean; sticker: string; forwarded: boolean; reactions: Reaction[]; system: boolean; mentions: { code: string; name: string; me: boolean }[] }
export type Conversation = { id: string; kind: ChatKind; name: string; peer: ChatPerson | null; members_count: number; last: { text: string; at: string; sender: string; mine: boolean } | null; unread: number; muted: boolean; stamp: string;
  /** Someone named me with @ in what I have not read. */ mentioned: boolean
  /** Out of my list until someone writes again. */ hidden: boolean
  /** The Team's name in the ERP; the group may go by another one here. */ team_name: string
  role: 'owner' | 'member'; can_manage: boolean; can_edit: boolean; can_invite: boolean; can_nick: boolean; can_style: boolean; can_leave: boolean; can_tag_all: boolean; logo: string; color: string; wallpaper: string; font: string }
/** Names the whole group (ADR 20261224-tin-nhan-tag-tat-ca): the same "code" and words the server knows. */
export const TAG_ALL = { code: '*', name: 'Tất cả' }
export type Look = Pick<Conversation, 'color' | 'wallpaper' | 'font'>
export type Thread = { messages: ChatMessage[]; has_more: boolean }

export const MAX_FILE = 10 * 1024 * 1024
export const MAX_FILES = 5
export const MAX_FORWARD = 10
/** ADR-0196: the six feelings, the same list the server accepts. */
export const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏']
/** Stickers are a name on the wire; these are the emoji ones, the drawn characters are in stickers.tsx. A name this build does not know shows as "Nhãn dán". */
export const STICKERS: { id: string; face: string; label: string; tone: string }[] = [
  ['xin-chao', '👋', 'Xin chào', '#2E90FA'], ['cam-on', '🙏', 'Cảm ơn', '#F79009'], ['ok-luon', '👍', 'Ok luôn', '#12B76A'], ['da-xong', '✅', 'Đã xong', '#12B76A'],
  ['chot-don', '💰', 'Chốt đơn', '#F79009'], ['len-luon', '🚀', 'Lên luôn', '#7A5AF8'], ['dat-muc-tieu', '🎯', 'Đạt mục tiêu', '#F04438'], ['doanh-so-tang', '📈', 'Tăng số', '#12B76A'],
  ['chuc-mung', '🎉', 'Chúc mừng', '#EE46BC'], ['co-len', '💪', 'Cố lên', '#F04438'], ['chay-qua', '🔥', 'Cháy quá', '#F04438'], ['hop-tac', '🤝', 'Hợp tác', '#2E90FA'],
  ['cuoi-xiu', '😂', 'Cười xỉu', '#F79009'], ['khoc-rong', '😭', 'Khóc ròng', '#2E90FA'], ['de-nghi', '🤔', 'Để nghĩ', '#7A5AF8'], ['xin-loi', '🙇', 'Xin lỗi', '#667085'],
  ['yeu-thuong', '❤️', 'Yêu thương', '#F04438'], ['tre-roi', '⏰', 'Trễ rồi', '#F04438'], ['buon-ngu', '😴', 'Buồn ngủ', '#667085'], ['ca-phe', '☕', 'Cà phê', '#B54708'],
  ['tra-sua', '🧋', 'Trà sữa', '#B54708'], ['di-an', '🍜', 'Đi ăn thôi', '#F79009'], ['sinh-nhat', '🎂', 'Sinh nhật', '#EE46BC'], ['ngu-ngon', '🌙', 'Ngủ ngon', '#7A5AF8'],
].map(([id, face, label, tone]) => ({ id, face, label, tone }))
const B = '/api/v1/chat/'
export const chatApi = {
  conversations: () => request<Conversation[]>(`${B}conversations/`),
  thread: (id: string, before?: number) => request<Thread>(`${B}conversations/${id}/messages/${before ? `?before=${before}` : ''}`),
  send: (id: string, body: { text: string; reply_to: number | null; files: File[]; mentions: string[] }) => {
    if (!body.files.length) return request<ChatMessage>(`${B}conversations/${id}/messages/`, { method: 'POST', body: JSON.stringify({ text: body.text, reply_to: body.reply_to, mentions: body.mentions }) })
    const form = new FormData()
    form.append('text', body.text)
    if (body.reply_to) form.append('reply_to', String(body.reply_to))
    if (body.mentions.length) form.append('mentions', body.mentions.join(','))
    for (const file of body.files) form.append('attachments', file, file.name)
    return request<ChatMessage>(`${B}conversations/${id}/messages/`, { method: 'POST', body: form })
  },
  sticker: (id: string, sticker: string, reply_to: number | null) => request<ChatMessage>(`${B}conversations/${id}/messages/`, { method: 'POST', body: JSON.stringify({ sticker, reply_to }) }),
  /** The same feeling again takes it back. */
  react: (id: string, message: number, emoji: string) => request<ChatMessage>(`${B}conversations/${id}/messages/${message}/react/`, { method: 'POST', body: JSON.stringify({ emoji }) }),
  /** Gone from my screen only. */
  hide: (id: string, message: number) => request<unknown>(`${B}conversations/${id}/messages/${message}/hide/`, { method: 'POST' }),
  forward: (id: string, message: number, to: string[]) => request<{ sent: number }>(`${B}conversations/${id}/messages/${message}/forward/`, { method: 'POST', body: JSON.stringify({ to }) }),
  recall: (id: string, message: number) => request<ChatMessage>(`${B}conversations/${id}/messages/${message}/recall/`, { method: 'POST' }),
  read: (id: string) => request<unknown>(`${B}conversations/${id}/read/`, { method: 'POST' }),
  mute: (id: string, muted: boolean) => request<Conversation>(`${B}conversations/${id}/mute/`, { method: 'POST', body: JSON.stringify({ muted }) }),
  members: (id: string) => request<ChatMember[]>(`${B}conversations/${id}/members/`),
  addMembers: (id: string, codes: string[]) => request<ChatMember[]>(`${B}conversations/${id}/members/`, { method: 'POST', body: JSON.stringify({ member_codes: codes }) }),
  removeMember: (id: string, code: string) => request<ChatMember[]>(`${B}conversations/${id}/members/remove/`, { method: 'POST', body: JSON.stringify({ code }) }),
  /** ADR-0201: a manager makes another member a manager, or takes it back. */
  setManager: (id: string, code: string, manager: boolean) => request<ChatMember[]>(`${B}conversations/${id}/members/role/`, { method: 'POST', body: JSON.stringify({ code, manager }) }),
  nickname: (id: string, code: string, nickname: string) => request<ChatMember[]>(`${B}conversations/${id}/members/nickname/`, { method: 'POST', body: JSON.stringify({ code, nickname }) }),
  shared: (id: string, kind: SharedKind, before?: number | null) => request<{ items: SharedItem[]; has_more: boolean; next: number | null }>(`${B}conversations/${id}/shared/?kind=${kind}${before ? `&before=${before}` : ''}`),
  hideConversation: (id: string, hidden: boolean) => request<unknown>(`${B}conversations/${id}/hide/`, { method: 'POST', body: JSON.stringify({ hidden }) }),
  /** ADR-0199, ADR-0201: name, picture and looks, by anyone in the conversation, shared by everyone in it. */
  settings: (id: string, body: { name?: string; remove_logo?: boolean } & Partial<Look>) => request<Conversation>(`${B}conversations/${id}/settings/`, { method: 'POST', body: JSON.stringify(body) }),
  logo: (id: string, file: File) => { const form = new FormData(); form.append('logo', file, file.name); return request<Conversation>(`${B}conversations/${id}/settings/`, { method: 'POST', body: form }) },
  /** Old messages gone from my screen only; `hide` takes the conversation out of my list too. */
  clear: (id: string, hide = false) => request<unknown>(`${B}conversations/${id}/clear/`, { method: 'POST', body: JSON.stringify({ hide }) }),
  leave: (id: string) => request<unknown>(`${B}conversations/${id}/leave/`, { method: 'POST' }),
  /** Gone for everyone, for good. */
  disband: (id: string) => request<unknown>(`${B}conversations/${id}/disband/`, { method: 'POST' }),
  people: () => request<ChatPerson[]>(`${B}people/`),
  open: (codes: string[], name: string) => request<Conversation>(`${B}conversations/`, { method: 'POST', body: JSON.stringify({ member_codes: codes, name }) }),
}
/** Calls `onNews` whenever something may have changed; returns the function that stops it. */
export function watch(onNews: () => void): () => void {
  const tick = () => { if (!document.hidden) onNews() }
  const timer = window.setInterval(tick, 3000)
  document.addEventListener('visibilitychange', tick)
  return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', tick) }
}
/** A photo from a phone is several MB; the chat keeps a copy no wider than 1920 px. Anything else goes as it is. */
export async function shrink(file: File): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 500 * 1024) return file
  try {
    const picture = await createImageBitmap(file), scale = Math.min(1, 1920 / Math.max(picture.width, picture.height))
    const canvas = document.createElement('canvas'); canvas.width = Math.round(picture.width * scale); canvas.height = Math.round(picture.height * scale)
    const pen = canvas.getContext('2d'); if (!pen) return file
    pen.fillStyle = '#fff'; pen.fillRect(0, 0, canvas.width, canvas.height); pen.drawImage(picture, 0, 0, canvas.width, canvas.height); picture.close()
    const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/jpeg', 0.85))
    return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file
  } catch { return file }
}
/** A group picture is a small square: the middle of what was picked, 256 px. */
export async function squareLogo(file: File): Promise<File> {
  const picture = await createImageBitmap(file), side = Math.min(picture.width, picture.height), canvas = document.createElement('canvas')
  canvas.width = canvas.height = 256
  canvas.getContext('2d')!.drawImage(picture, (picture.width - side) / 2, (picture.height - side) / 2, side, side, 0, 0, 256, 256); picture.close()
  const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/png'))
  if (!blob) throw new Error('Không đọc được ảnh này.')
  return new File([blob], 'nhom.png', { type: 'image/png' })
}
