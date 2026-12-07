// Port of crm_domain/test_webcake_webhook.WebhookTests.test_customer_fallback_only_for_missing_fields.
import { describe, expect, it } from 'vitest'
import { customer_data, customer_issue } from './webcake_customer.js'

describe('webcake_customer', () => {
  it('test_customer_fallback_only_for_missing_fields', () => {
    expect(customer_data({ full_name: 'Top', fields: { full_name: 'Nested' } }).full_name).toBe('Top')
    expect(customer_data({ full_name: ' ', fields: { full_name: 'Nested' } }).full_name).toBe('Nested')
    expect(customer_issue({ full_name: { bad: 1 }, fields: { full_name: 'Nested' } })).toBe('missing_customer_name')
    expect(customer_issue({ full_name: 'Name', phone_number: 'bad', fields: { phone_number: '0900000001' } })).toBe('invalid_customer_phone')
  })

  it('keeps the evidence and only adds the two customer keys', () => {
    const payload = { display_id: 3, fields: { phone_number: ' 0900 000 001 ' }, full_name: ' Synthetic ' }
    expect(customer_data(payload)).toEqual({ display_id: 3, fields: { phone_number: ' 0900 000 001 ' }, full_name: 'Synthetic', phone_number: '0900 000 001' })
    expect(payload.full_name).toBe(' Synthetic ')
    expect(customer_issue(payload)).toBe('')
  })
})
