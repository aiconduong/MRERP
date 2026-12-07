// crm_domain/currencies.py — ADR-0108 (26/11, user: every Team the same): the one list of currencies a Team may
// sell or advertise in. A Team's currency is an input (its pages and ad accounts say it); a rate to VND is an input
// too (the month's rate box). Code never branches on one Team's currency.
import { CURRENCIES } from './combo_price_v1.js'

export const FOREIGN = CURRENCIES.filter(c => c !== 'VND')

// Price text units -> currency. Longest first so 'S$' is never read as '$'.
export const UNITS: Record<string, string> = {
  'php': 'PHP', '₱': 'PHP', 'peso': 'PHP', 'pesos': 'PHP',
  'myr': 'MYR', 'rm': 'MYR', 'ringgit': 'MYR',
  'thb': 'THB', '฿': 'THB', 'baht': 'THB',
  'sgd': 'SGD', 's$': 'SGD',
  'idr': 'IDR', 'rp': 'IDR',
  'eur': 'EUR', '€': 'EUR',
  'gbp': 'GBP', '£': 'GBP',
  'usd': 'USD', '$': 'USD',
  'vnd': 'VND', 'vnđ': 'VND', 'đồng': 'VND', 'đ': 'VND',
}
export const SYMBOLS = ['S$', 'RM', 'Rp', '₱', '฿', '€', '£', '$'] as const

/** str.casefold() for the texts this module sees (lower() plus the full case folds that differ). */
export function casefold(s: string): string {
  return s.toLowerCase().replace(/ß/g, 'ss').replace(/ς/g, 'σ').replace(/ſ/g, 's')
}

export function unit_currency(unit: string): string {
  const key = casefold(unit)
  return Object.hasOwn(UNITS, key) ? UNITS[key] : (['k', 'nghìn', 'ngàn'].includes(key) ? 'VND' : '')
}
