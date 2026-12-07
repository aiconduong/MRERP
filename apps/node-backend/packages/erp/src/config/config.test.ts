// No Python test targets config/* directly; these pin the ported behaviour of settings.py and file_storage.py.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ApiError, type UploadedFile, memoryCache, runWith } from '@mrerp/core'
import { ImproperlyConfigured, load_settings } from './settings.js'
import { content_disposition_header, delete_stored_file, protected_file_response, save_upload, validate_upload, FileNotFoundError } from './file_storage.js'
import { _detail, _error_code } from './exceptions.js'

const file = (filename: string, data: Buffer | string, mimetype = ''): UploadedFile => ({ field: 'attachments', filename, mimetype, data: Buffer.from(data as any) })

describe('config.settings', () => {
  it('defaults match settings.py', () => {
    const s = load_settings({})
    expect([s.APP_ENV, s.IDENTITY_MODE, s.MOCK_IDENTITY_ENABLED, s.DEBUG, s.SESSION_COOKIE_NAME, s.CSRF_COOKIE_NAME]).toEqual(['development', 'mock', true, true, 'sessionid', 'csrftoken'])
    expect(s.ALLOWED_HOSTS).toEqual(['localhost', '127.0.0.1'])
    expect(s.OIDC_REDIRECT_URI).toBe('http://127.0.0.1:4193/api/v1/auth/oidc/callback/')
    expect(Object.keys(s.CELERY_BEAT_SCHEDULE)).toContain('identity-retry-locks')
  })

  it('refuses unsafe combinations with the Django messages', () => {
    expect(() => load_settings({ MRERP_IDENTITY_MODE: 'native' })).toThrow('OIDC and Mock Identity cannot be enabled together.')
    expect(() => load_settings({ MRERP_ENV: 'production', MRERP_MOCK_IDENTITY: 'false', MRERP_IDENTITY_MODE: 'mock' })).toThrow('Production requires native Identity.')
    expect(() => load_settings({ MRERP_ENV: 'production', MRERP_MOCK_IDENTITY: 'false', MRERP_IDENTITY_MODE: 'native' })).toThrow('Production requires a shared Redis security cache.')
    expect(() => load_settings({ MRERP_CRM_COMPANY_READ_TEAM_UUIDS: 'nope' })).toThrow(ImproperlyConfigured)
    const native = load_settings({ MRERP_IDENTITY_MODE: 'native', MRERP_MOCK_IDENTITY: 'false', MRERP_CRM_COMPANY_READ_TEAM_UUIDS: ' {12345678-1234-1234-1234-1234567890AB} ' })
    expect(native.CRM_COMPANY_READ_TEAM_UUIDS).toEqual(['12345678-1234-1234-1234-1234567890ab'])
    expect(Object.keys(native.CELERY_BEAT_SCHEDULE)).not.toContain('identity-retry-locks')
  })
})

describe('config.exceptions', () => {
  it('error code and detail rules', () => {
    expect(_error_code(new ApiError(403, 'x', 'view_as_read_only'))).toBe('view_as_read_only')
    expect(_error_code(new ApiError(400, { a: ['b'] }))).toBe('validation_error')
    expect(_error_code(new ApiError(418, ['x']))).toBe('request_failed')
    expect(_detail({ detail: 'd' })).toBe('d')
    expect(_detail({ a: 1 })).toBe('Dữ liệu gửi lên không hợp lệ.')
    expect(_detail(['a', 'b'])).toBe('a b')
  })
})

describe('config.file_storage', () => {
  const errorOf = (fn: () => unknown) => { try { fn(); return null } catch (e) { return (e as ApiError).data } }

  it('validates names, types, sizes and content', () => {
    expect(validate_upload(file('a.txt', 'hello', 'text/plain'))).toEqual(['a.txt', '.txt', 'text/plain'])
    expect(validate_upload(file('Photo.PNG', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]), 'image/png'))[1]).toBe('.png')
    expect(errorOf(() => validate_upload(file('../a.txt', 'x', 'text/plain')))).toEqual({ attachments: ['Tên file không hợp lệ.'] })
    expect(errorOf(() => validate_upload(file(' a.txt', 'x', 'text/plain')))).toEqual({ attachments: ['Tên file không hợp lệ.'] })
    expect(errorOf(() => validate_upload(file('a.exe', 'x', 'application/x-msdownload')))).toEqual({ attachments: ['Loại file .exe không được hỗ trợ.'] })
    expect(errorOf(() => validate_upload(file('README', 'x', 'text/plain')))).toEqual({ attachments: ['Loại file (không có đuôi) không được hỗ trợ.'] })
    expect(errorOf(() => validate_upload(file('a.txt', '', 'text/plain')))).toEqual({ attachments: ['Mỗi file phải lớn hơn 0 byte và không quá 10 MB.'] })
    expect(errorOf(() => validate_upload(file('a.pdf', '%PDF-1', 'text/plain')))).toEqual({ attachments: ['MIME của file không khớp loại file được phép.'] })
    expect(errorOf(() => validate_upload(file('a.txt', '  <HTML>', 'text/plain')))).toEqual({ attachments: ['Nội dung HTML, script hoặc SVG không được phép.'] })
    expect(errorOf(() => validate_upload(file('a.pdf', 'nope', 'application/pdf')))).toEqual({ attachments: ['Nội dung PDF không hợp lệ.'] })
    expect(validate_upload(file('a.pdf', '%PDF-1.7', ''))).toEqual(['a.pdf', '.pdf', 'application/pdf'])
    expect(errorOf(() => validate_upload(file('a.txt', 'a\0b', 'text/plain')))).toEqual({ attachments: ['File văn bản chứa dữ liệu nhị phân không hợp lệ.'] })
  })

  it('any_type keeps odd files as octet-stream but still limits size', () => {
    expect(validate_upload(file('tool.exe', 'MZ', 'application/x-msdownload'), { any_type: true })).toEqual(['tool.exe', '.bin', 'application/octet-stream'])
    expect(validate_upload(file('empty.txt', '', 'text/plain'), { any_type: true })).toEqual(['empty.txt', '.bin', 'application/octet-stream'])
    expect(errorOf(() => validate_upload(file('big.bin', Buffer.alloc(11), ''), { any_type: true, max_file_size: 10 }))).toEqual({ attachments: ['Mỗi file không quá 0 MB.'] })
  })

  it('content disposition like Django', () => {
    expect(content_disposition_header(true, 'a "b".txt')).toBe('attachment; filename="a \\"b\\".txt"')
    expect(content_disposition_header(true, 'Bảng lương.xlsx')).toBe("attachment; filename*=utf-8''B%E1%BA%A3ng%20l%C6%B0%C6%A1ng.xlsx")
  })

  it('stores, serves and deletes inside MEDIA_ROOT only', async () => {
    const media = mkdtempSync(join(tmpdir(), 'media-'))
    const cache = memoryCache()
    const rt = { db: null as any, cache, config: { env: 'test', identityMode: 'mock', cache, crmBridgePublicKeysPath: '', resetPassword: '', extra: { MRERP_MEDIA_ROOT: media } } }
    try {
      await runWith(rt, async () => {
        const stored = await save_upload(file('guide.txt', 'hello team', 'text/plain'), 'documents')
        expect(stored).toMatchObject({ original_name: 'guide.txt', content_type: 'text/plain', size: 10 })
        expect(stored.storage_key).toMatch(/^documents\/[0-9a-f]{32}\.txt$/)
        const out = await protected_file_response(stored.storage_key, 'guide.txt', 'text/plain')
        expect(out.status).toBe(200)
        expect(out.headers['content-disposition']).toBe('attachment; filename="guide.txt"')
        expect(out.headers['cache-control']).toBe('private, no-store')
        await expect(protected_file_response('../outside.txt', 'x', 'text/plain')).rejects.toBeInstanceOf(FileNotFoundError)
        await delete_stored_file(stored.storage_key)
        await expect(protected_file_response(stored.storage_key, 'guide.txt', 'text/plain')).rejects.toBeInstanceOf(FileNotFoundError)
        await delete_stored_file(stored.storage_key)
      })
    } finally {
      rmSync(media, { recursive: true, force: true })
    }
  })
})
