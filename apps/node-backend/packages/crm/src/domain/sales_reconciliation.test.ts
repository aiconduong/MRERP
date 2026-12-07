// Node-side checks for crm_domain/sales_reconciliation.py (the prod image has no Python test for it).
// process_reconciliation holds the 8465012 advisory lock on its own transaction while the step runs on other
// connections; with PGlite (one connection) this must still finish, and a free lock with no open run answers false.
import { describe, expect, it } from 'vitest'
import { crmTestApp } from '../platform/testing.js'
import { digest, process_reconciliation, public_ } from './sales_reconciliation.js'

describe('sales_reconciliation (Node checks)', () => {
  it('process_reconciliation answers false when no run is open, and does not block when called again', async () => {
    const t = await crmTestApp([])
    expect(await t.run(() => process_reconciliation())).toBe(false)
    expect(await t.run(() => process_reconciliation())).toBe(false)
  })

  it('public_(null) is null and digest is stable for the same value', () => {
    expect(public_(null)).toBeNull()
    expect(digest({ b: 1, a: [1, 2] })).toBe(digest({ a: [1, 2], b: 1 }))
  })
})
