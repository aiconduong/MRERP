// Tin nhắn (ADR-0194): one "conversation" for both a private chat (direct) and groups. `watch` is the only place that
// knows how news arrives, so the transport (asking every few seconds now, a held connection later) can change without
// touching the screen.
import { request } from '../api'

export type ChatPerson = { code: string; name: string; title?: string; working?: boolean }
export type ChatMember = ChatPerson & { role: 'owner' | 'member' }
export type ChatKind = 'direct' | 'group' | 'team' | 'company'
export type ChatFile = { name: string; kind: 'image' | 'file'; url: string; size: number; expired: boolean }
/** A file picked but not sent yet. */
export type Draft = { file: File; name: string; kind: 'image' | 'file'; url: string; size: number }
export type ChatMessage = { id: number; sender: ChatPerson; mine: boolean; text: string; at: string; reply_to: { id: number; name: string; text: string } | null; files: ChatFile[]; edited: boolean; recalled: boolean; can_recall: boolean }
export type Conversation = { id: string; kind: ChatKind; name: string; peer: ChatPerson | null; members_count: number; last: { text: string; at: string; sender: string; mine: boolean } | null; unread: number; muted: boolean; stamp: string }
export type Thread = { messages: ChatMessage[]; has_more: boolean }

export const MAX_FILE = 10 * 1024 * 1024
export const MAX_FILES = 5
const B = '/api/v1/chat/'
export const chatApi = {
  conversations: () => request<Conversation[]>(`${B}conversations/`),
  thread: (id: string, before?: number) => request<Thread>(`${B}conversations/${id}/messages/${before ? `?before=${before}` : ''}`),
  send: (id: string, body: { text: string; reply_to: number | null; files: File[] }) => {
    if (!body.files.length) return request<ChatMessage>(`${B}conversations/${id}/messages/`, { method: 'POST', body: JSON.stringify({ text: body.text, reply_to: body.reply_to }) })
    const form = new FormData()
    form.append('text', body.text)
    if (body.reply_to) form.append('reply_to', String(body.reply_to))
    for (const file of body.files) form.append('attachments', file, file.name)
    return request<ChatMessage>(`${B}conversations/${id}/messages/`, { method: 'POST', body: form })
  },
  recall: (id: string, message: number) => request<ChatMessage>(`${B}conversations/${id}/messages/${message}/recall/`, { method: 'POST' }),
  read: (id: string) => request<unknown>(`${B}conversations/${id}/read/`, { method: 'POST' }),
  mute: (id: string, muted: boolean) => request<Conversation>(`${B}conversations/${id}/mute/`, { method: 'POST', body: JSON.stringify({ muted }) }),
  members: (id: string) => request<ChatMember[]>(`${B}conversations/${id}/members/`),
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
