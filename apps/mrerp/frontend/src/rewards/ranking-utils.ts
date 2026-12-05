// Helpers for the ranking boards (user 04/12/2026 redesign).
export const money = (value: string | number | null | undefined) => value === null || value === undefined || value === '' ? '—' : Number(value).toLocaleString('vi-VN', { maximumFractionDigits: 0 })

export function initials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (!words.length) return '?'
  return (words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words[words.length - 1][0]).toLocaleUpperCase('vi')
}

export const matchesSearch = (query: string, ...values: string[]) => !query || values.join(' ').toLocaleLowerCase('vi').includes(query.trim().toLocaleLowerCase('vi'))
