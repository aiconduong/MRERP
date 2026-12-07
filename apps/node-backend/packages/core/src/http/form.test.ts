// QueryDict semantics for form and multipart bodies: data[key] is the last value, formList/ListField see every value.
import { describe, expect, it } from 'vitest'
import { createApp } from './app.js'
import { dateField, listField } from './fields.js'
import { formList } from './form.js'

const db: any = { query: async () => ({ rows: [], rowCount: 0 }), tx: async (fn: any) => fn(db) }
const settings = { env: 'test', secretKey: 'k', trustProxyHeaders: false, allowedHosts: [], csrfTrustedOrigins: [], sessionCookieName: 's', csrfCookieName: 'c', secureCookies: false }

async function probe() {
  const app = createApp({ settings, db, middleware: [] })
  app.view('/p/', { post: ctx => { const errors = {}; return { last: ctx.data.sources ?? null, list: formList(ctx.data, 'sources') ?? null, field: listField(ctx.data, 'sources', errors, v => v, { required: false }) ?? null, errors } } }, { auth: 'none', permissions: [] })
  await app.fastify.ready()
  return app
}

describe('form data (QueryDict)', () => {
  it('urlencoded keeps every value of a repeated key', async () => {
    const app = await probe()
    const r = await app.fastify.inject({ method: 'POST', url: '/p/', headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: 'sources=orders&sources=costs' })
    expect(JSON.parse(r.body)).toEqual({ last: 'costs', list: ['orders', 'costs'], field: ['orders', 'costs'], errors: {} })
  })

  it('multipart keeps every value of a repeated key, one value is a list of one', async () => {
    const app = await probe()
    const b = 'XyZ'
    const part = (v: string) => `--${b}\r\nContent-Disposition: form-data; name="sources"\r\n\r\n${v}\r\n`
    let r = await app.fastify.inject({ method: 'POST', url: '/p/', headers: { 'content-type': `multipart/form-data; boundary=${b}` }, payload: part('orders') + part('costs') + `--${b}--\r\n` })
    expect(JSON.parse(r.body)).toEqual({ last: 'costs', list: ['orders', 'costs'], field: ['orders', 'costs'], errors: {} })
    r = await app.fastify.inject({ method: 'POST', url: '/p/', headers: { 'content-type': `multipart/form-data; boundary=${b}` }, payload: part('orders') + `--${b}--\r\n` })
    expect(JSON.parse(r.body).field).toEqual(['orders'])
  })

  it('JSON bodies are not form data', async () => {
    const app = await probe()
    const r = await app.fastify.inject({ method: 'POST', url: '/p/', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ sources: ['orders'] }) })
    expect(JSON.parse(r.body)).toEqual({ last: ['orders'], list: null, field: ['orders'], errors: {} })
  })

  it('date "" is null for form input, invalid for JSON (DRF Field.get_value)', async () => {
    const app = createApp({ settings, db, middleware: [] })
    app.view('/d/', { post: ctx => { const errors: any = {}; const v = dateField(ctx.data, 'd', errors, { allowNull: true }); return { v: v === undefined ? 'missing' : v, errors } } }, { auth: 'none', permissions: [] })
    await app.fastify.ready()
    let r = await app.fastify.inject({ method: 'POST', url: '/d/', headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: 'd=' })
    expect(JSON.parse(r.body)).toEqual({ v: null, errors: {} })
    r = await app.fastify.inject({ method: 'POST', url: '/d/', headers: { 'content-type': 'application/json' }, payload: '{"d":""}' })
    expect(Object.keys(JSON.parse(r.body).errors)).toEqual(['d'])
  })

  it('a file part without Content-Type has an empty type, like Django', async () => {
    const app = createApp({ settings, db, middleware: [] })
    app.view('/f/', { post: ctx => ({ types: (ctx.files ?? []).map((f: any) => f.mimetype) }) }, { auth: 'none', permissions: [] })
    await app.fastify.ready()
    const b = 'XyZ'
    const r = await app.fastify.inject({ method: 'POST', url: '/f/', headers: { 'content-type': `multipart/form-data; boundary=${b}` }, payload: `--${b}\r\nContent-Disposition: form-data; name="cv"; filename="a.pdf"\r\n\r\n%PDF-1\r\n--${b}--\r\n` })
    expect(JSON.parse(r.body)).toEqual({ types: [''] })
  })
})
