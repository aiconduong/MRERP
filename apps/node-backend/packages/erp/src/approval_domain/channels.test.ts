// Port of approval_domain/tests.py FlowTests.test_whatsapp_failure_never_breaks_the_flow (channels.py part).
// The end-to-end half (POST /requests/ returns 201) is ported with the views tests.
import { afterEach, describe, expect, it } from 'vitest'
import { _set_send, send_whatsapp, whatsapp_enabled } from './channels.js'

describe('channels', () => {
  afterEach(() => { delete process.env.MRERP_APPROVAL_WHATSAPP; _set_send(null) })

  it('test_whatsapp_failure_never_breaks_the_flow', async () => {
    process.env.MRERP_APPROVAL_WHATSAPP = 'true'
    _set_send(() => { throw new Error('down') })
    await expect(send_whatsapp({ uuid: 'x' }, 'YC-0001')).resolves.toBe(false)
  })

  it('off unless MRERP_APPROVAL_WHATSAPP is 1/true/on; no provider yet means no message', async () => {
    expect(whatsapp_enabled()).toBe(false)
    expect(await send_whatsapp({ uuid: 'x' }, 't')).toBe(false)
    for (const v of ['1', 'TRUE', 'On']) { process.env.MRERP_APPROVAL_WHATSAPP = v; expect(whatsapp_enabled()).toBe(true) }
    process.env.MRERP_APPROVAL_WHATSAPP = 'yes'
    expect(whatsapp_enabled()).toBe(false)
    process.env.MRERP_APPROVAL_WHATSAPP = 'on'
    expect(await send_whatsapp({ uuid: 'x' }, 't')).toBe(false) // default _send raises (OD-30)
    let sent = 0
    _set_send(() => { sent++ })
    expect(await send_whatsapp({ uuid: 'x' }, 't')).toBe(true)
    expect(sent).toBe(1)
  })
})
