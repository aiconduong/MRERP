// 18/12/2026: Nhân sự read its 5 pages of people one after another (~2 s). After the first page the count and page
// size are known, so the other pages are asked for at the same time and joined back in page order.
export interface PageOf<T> { count?: number; next: string | null; results: T[] }

export async function fetchAllPages<T>(path: string, get: (path: string) => Promise<PageOf<T>>, origin = 'http://x'): Promise<T[]> {
  const local = (url: string) => { const u = new URL(url, origin); return `${u.pathname}${u.search}` }
  const first = await get(path)
  const results = [...first.results]
  let next = first.next
  const size = first.results.length
  if (next && typeof first.count === 'number' && size > 0) {
    const pages = Math.ceil(first.count / size)
    const template = new URL(next, origin)
    const urls: string[] = []
    for (let n = 2; n <= pages; n += 1) { template.searchParams.set('page', String(n)); urls.push(local(template.toString())) }
    const rest = await Promise.all(urls.map(get))
    for (const page of rest) results.push(...page.results)
    next = rest.length ? rest[rest.length - 1].next : next
  }
  // Rows added meanwhile (or a server without count): carry on one page at a time.
  while (next) {
    const page = await get(local(next))
    results.push(...page.results)
    next = page.next
  }
  return results
}
