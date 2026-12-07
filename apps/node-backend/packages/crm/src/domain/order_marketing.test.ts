// Port of the marketing_summary assertions of test_company_orders.test_marketing_summary_links_and_redaction
// (the /orders/ part belongs to the orders view port).
import { describe, expect, it } from 'vitest'
import { marketing_summary } from './order_marketing.js'

describe('order_marketing', () => {
  it('test_marketing_summary_links_and_redaction', () => {
    expect(marketing_summary({ landing_url: 'https://example.test/book?utm_campaign=Campaign+QA&phone=123&fbclid=tracking' }))
      .toEqual({ campaign_name: 'Campaign QA', landing_url: 'https://example.test/book' })
    for (const url of ['javascript:alert(1)', 'https://user:pass@example.test/book', 'not a link']) {
      expect(marketing_summary({ landing_url: url })).toEqual({ campaign_name: null, landing_url: null })
    }
    expect(marketing_summary({ landing_url: 'https://example.test/?utm_campaign=A&utm_campaign=B' }).campaign_name).toBeNull()
    expect(marketing_summary({ landing_url: 'https://example.test/book' }).campaign_name).toBeNull()
  })
})
