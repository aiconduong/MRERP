// Tin nhắn, đợt 1: news reaches a screen at once over one held connection per open tab (server-sent events), and who is
// writing is kept here, in memory. One API process serves the ERP; with several, both would move to a shared store.
import { PassThrough } from 'node:stream'

/** Every open tab of the ERP holds one (26/12/2026: also outside Tin nhắn, for the sound of a new message). */
const MAX_LINES = 10
const BEAT_MS = 25_000
/** A line is closed after this long; the browser opens a new one, which checks the login again. */
const LINE_MS = 10 * 60_000
const lines = new Map<string, Set<PassThrough>>()

/** A held connection for this person: a line of text is written to it whenever something of theirs may have changed. */
export function listen(employee: string): PassThrough {
  const line = new PassThrough(), mine = lines.get(employee) ?? new Set<PassThrough>()
  lines.set(employee, mine)
  if (mine.size >= MAX_LINES) [...mine][0].end()
  mine.add(line)
  line.write('retry: 3000\n\n')
  const beat = setInterval(() => line.write(': .\n\n'), BEAT_MS), end = setTimeout(() => line.end(), LINE_MS)
  beat.unref(); end.unref()
  const done = () => { clearInterval(beat); clearTimeout(end); mine.delete(line); if (!mine.size && lines.get(employee) === mine) lines.delete(employee) }
  line.once('close', done); line.once('end', done); line.once('error', done)
  return line
}
export const listening = () => lines.size > 0
/** "Look again": to every open screen of these people. Says nothing of what changed; the screen asks as that person. */
export function ring(employees: Iterable<string>): void {
  for (const employee of employees) for (const line of lines.get(employee) ?? []) line.write('data: 1\n\n')
}
/** Ends every line (tests, shutdown). */
export function hang_up(): void { for (const set of [...lines.values()]) for (const line of [...set]) line.end() }

// ---------------------------------------------------------------- who is writing
export const TYPING_MS = 5000
interface Writer { uuid: string; code: string; name: string; until: number; timer: NodeJS.Timeout }
const writers = new Map<string, Map<string, Writer>>()

/** `who` is writing in `conversation` for the next few seconds; `onEnd` runs when that lapses without a new call. */
export function start_typing(conversation: string, who: { uuid: string; code: string; name: string }, onEnd: () => void): void {
  const here = writers.get(conversation) ?? new Map<string, Writer>()
  writers.set(conversation, here)
  const was = here.get(who.uuid)
  if (was) clearTimeout(was.timer)
  const timer = setTimeout(() => { if (stop_typing(conversation, who.uuid)) onEnd() }, TYPING_MS)
  timer.unref()
  here.set(who.uuid, { ...who, until: Date.now() + TYPING_MS, timer })
}
/** True when that person was writing there. */
export function stop_typing(conversation: string, employee: string): boolean {
  const here = writers.get(conversation), was = here?.get(employee)
  if (!here || !was) return false
  clearTimeout(was.timer); here.delete(employee)
  if (!here.size) writers.delete(conversation)
  return true
}
export function typing_in(conversation: string, except: string): { code: string; name: string }[] {
  const t = Date.now()
  return [...(writers.get(conversation)?.values() ?? [])].filter(w => w.uuid !== except && w.until > t).map(w => ({ code: w.code, name: w.name }))
}
export function forget_typing(): void { for (const here of writers.values()) for (const w of here.values()) clearTimeout(w.timer); writers.clear() }
