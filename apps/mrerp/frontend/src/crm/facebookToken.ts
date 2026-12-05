import { request } from '../api'

// ADR-0038/0080: the token is encrypted in the browser for the reader only (RSA-OAEP + AES-GCM); CRM never reads it.
const url = '/api/v1/crm/facebook/configuration/'
export type Challenge = { nonce: string; revision: string; public_key: string; actor: string; source: string }
const encode = (value: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(value)))

export async function encrypt(token: string, challenge: Challenge) {
  const publicKey = await crypto.subtle.importKey('spki', Uint8Array.from(atob(challenge.public_key), c => c.charCodeAt(0)), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt'])
  const aes = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt'])
  const iv = crypto.getRandomValues(new Uint8Array(12)), encoder = new TextEncoder()
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(challenge.nonce) }, aes,
    encoder.encode(JSON.stringify({ token, revision: challenge.revision, actor: challenge.actor, source: challenge.source })))
  const key = await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, publicKey, await crypto.subtle.exportKey('raw', aes))
  return { nonce: challenge.nonce, key: encode(key), iv: encode(iv), ciphertext: encode(ciphertext) }
}

// ADR-0124: one save of one token box. `add` starts Token N+1; `token` replaces Token 2…N; neither = Token 1
// (`create` gives a Team on the shared token its own Token 1).
export type TokenSaveResult = { merged_into?: string; detail?: string; token?: string }
export async function saveFacebookToken(team: string, value: string, { mode, token }: { mode?: 'rotate' | 'create' | 'add'; token?: string | null } = {}) {
  if (!crypto.subtle) throw new Error('Mở bằng localhost hoặc HTTPS để lưu token.')
  const body = token ? { team, action: 'challenge', token } : mode === 'create' || mode === 'add' ? { team, action: 'challenge', mode } : { team, action: 'challenge' }
  const challenge = await request<Challenge>(url, { method: 'POST', body: JSON.stringify(body) })
  const envelope = await encrypt(value, challenge)
  return request<TokenSaveResult>(url, { method: 'POST', body: JSON.stringify({ team, action: 'rotate', envelope, source: challenge.source }) })
}
