// POS refuses a key that asks too often (429). Each key asks one thing at a time with a pause between, and a refused
// question waits and is asked again, so a long list goes on from the same page instead of starting over.
import type { _get } from '../../../packages/crm/src/domain/pos_client.js'
import { code_of } from './tool.js'

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))

export function paced(get: typeof _get, gap_ms = 400, waits = [15_000, 30_000, 60_000], wait = sleep): typeof _get {
  const last = new Map<string, Promise<unknown>>()
  return (path, key, query = null) => {
    const ask = async () => {
      for (let turn = 0; ; turn++) {
        try { return await get(path, key, query) } catch (e) {
          if (code_of(e) !== 'rate_limited' || turn >= waits.length) throw e
          await wait(waits[turn])
        }
      }
    }
    const answer = (last.get(key) ?? Promise.resolve()).then(ask)
    last.set(key, answer.catch(() => {}).then(() => wait(gap_ms)))
    return answer
  }
}
