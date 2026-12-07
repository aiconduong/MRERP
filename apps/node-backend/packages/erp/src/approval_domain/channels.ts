// Port of approval_domain/channels.py: external channels for approval notices.
//
// ADR-0093 / OD-30: WhatsApp is wanted but no sending channel is chosen yet. The ERP notification bell is the
// primary channel; this hook stays off until a provider is decided, and it can never break the ERP flow.

export function whatsapp_enabled(): boolean {
  return ['1', 'true', 'on'].includes((process.env.MRERP_APPROVAL_WHATSAPP ?? '').toLowerCase())
}

type Sender = (employee: any, text: string) => Promise<void> | void

/** Replaced once OD-30 picks a provider. */
const default_send: Sender = () => {
  throw new Error('No WhatsApp provider configured (OD-30).')
}

let current_send: Sender = default_send

/** channels._send (mock.patch("approval_domain.channels._send") in tests -> _set_send). */
export function _send(employee: any, text: string): Promise<void> | void {
  return current_send(employee, text)
}

/** Test hook standing in for mock.patch of _send; pass null to restore the default. */
export function _set_send(fn: Sender | null): void {
  current_send = fn ?? default_send
}

/** Best effort. Returns true only when a message was handed to a provider. */
export async function send_whatsapp(employee: any, text: string): Promise<boolean> {
  if (!whatsapp_enabled()) return false
  try {
    await _send(employee, text)
    return true
  } catch {
    // An external channel must never fail the request. Never log the text or phone numbers.
    console.warn('approval whatsapp send failed', { employee: String(employee?.uuid ?? employee?.pk ?? '') })
    return false
  }
}
