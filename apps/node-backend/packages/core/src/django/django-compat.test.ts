// Cross-checks against the real Django (python must have Django 5.2 installed, as for the backend tests).
import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { sessionAuthHash } from './auth.js'
import { checkCsrf, mask, newSecret, unmask } from './csrf.js'
import { checkPassword, makePassword } from './password.js'
import { dumps, loads } from './signing.js'

const SECRET = 'test-secret-key-for-node-compat-0123456789-abcdefghijklmnop'
const SALT = 'django.contrib.sessions.SessionStore'

function django(code: string, input = ''): string {
  const prelude = `import sys, json\nfrom django.conf import settings\nsettings.configure(SECRET_KEY=${JSON.stringify(SECRET)}, PASSWORD_HASHERS=['django.contrib.auth.hashers.PBKDF2PasswordHasher'])\nimport django\ndjango.setup()\n`
  return execFileSync('python', ['-c', prelude + code], { input, encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } }).trim()
}

describe('Django signing (sessions)', () => {
  const data = { _auth_user_id: '12', _auth_user_backend: 'django.contrib.auth.backends.ModelBackend', _auth_user_hash: 'ab'.repeat(32), native_started: 1764900000.123456, native_seen: 1764900100.5, _session_expiry: 28800, note: 'Tiếng Việt ✓', view_as: { user_id: 3, started: 1764900000.25, id: 'f'.repeat(32) } }

  it('reads a session Django wrote', () => {
    const signed = django(`from django.core import signing\nfrom django.core.signing import JSONSerializer\nprint(signing.dumps(json.loads(sys.stdin.read()), salt=${JSON.stringify(SALT)}, serializer=JSONSerializer, compress=True))`, JSON.stringify(data))
    expect(loads(signed, SECRET, SALT)).toEqual(data)
  })

  it('writes a session Django reads', () => {
    const signed = dumps(data, SECRET, SALT)
    const back = django(`from django.core import signing\nfrom django.core.signing import JSONSerializer\nprint(json.dumps(signing.loads(sys.stdin.read().strip(), salt=${JSON.stringify(SALT)}, serializer=JSONSerializer), ensure_ascii=False))`, signed)
    expect(JSON.parse(back)).toEqual(data)
  })

  // zlib builds differ (Node bundles another zlib), so only the uncompressed form is byte-identical.
  it('produces the exact same uncompressed string as Django for the same timestamp', () => {
    const now = 1764900000000
    const py = django(`from unittest import mock\nfrom django.core import signing\nfrom django.core.signing import JSONSerializer\nwith mock.patch('time.time', return_value=${now / 1000}):\n    print(signing.dumps(json.loads(sys.stdin.read()), salt=${JSON.stringify(SALT)}, serializer=JSONSerializer, compress=False))`, JSON.stringify(data))
    expect(dumps(data, SECRET, SALT, false, now)).toBe(py)
  })

  it('rejects a tampered session', () => {
    const signed = dumps({ a: 1 }, SECRET, SALT)
    expect(() => loads(signed.slice(0, -2) + 'xx', SECRET, SALT)).toThrow()
    expect(() => loads(signed, SECRET + 'x', SALT)).toThrow()
  })
})

describe('Django passwords', () => {
  it('checks a hash Django made and Django checks a hash Node made', () => {
    const fromDjango = django(`from django.contrib.auth.hashers import make_password\nprint(make_password('Mật-khẩu 123'))`)
    expect(checkPassword('Mật-khẩu 123', fromDjango)).toEqual({ ok: true, mustUpdate: false })
    expect(checkPassword('Mật-khẩu 124', fromDjango).ok).toBe(false)
    const fromNode = makePassword('Mật-khẩu 123')
    expect(django(`from django.contrib.auth.hashers import check_password\nprint(check_password('Mật-khẩu 123', sys.stdin.read().strip()))`, fromNode)).toBe('True')
  })

  it('flags older iteration counts for upgrade and refuses unusable passwords', () => {
    const old = makePassword('abc', 'saltsaltsalt', 600_000)
    expect(checkPassword('abc', old)).toEqual({ ok: true, mustUpdate: true })
    expect(checkPassword('abc', '!unusable').ok).toBe(false)
    expect(checkPassword('', makePassword('')).ok).toBe(false)
  })

  it('computes the session auth hash like AbstractBaseUser.get_session_auth_hash', () => {
    const encoded = makePassword('x', 'fixedsalt')
    const py = django(`from django.utils.crypto import salted_hmac\nprint(salted_hmac('django.contrib.auth.models.AbstractBaseUser.get_session_auth_hash', sys.stdin.read().strip(), algorithm='sha256').hexdigest())`, encoded)
    expect(sessionAuthHash(encoded, SECRET)).toBe(py)
  })
})

describe('Django CSRF', () => {
  it('unmasks tokens Django masked and Django accepts tokens Node masked', () => {
    const secret = newSecret()
    const masked = django(`from django.middleware.csrf import _mask_cipher_secret\nprint(_mask_cipher_secret(sys.stdin.read().strip()))`, secret)
    expect(unmask(masked)).toBe(secret)
    const ours = mask(secret)
    expect(django(`from django.middleware.csrf import _unmask_cipher_token\nprint(_unmask_cipher_token(sys.stdin.read().strip()))`, ours)).toBe(secret)
  })

  it('applies origin, referer and token rules', () => {
    const secret = newSecret()
    const base = { method: 'POST', secure: true, host: 'mrecom.vn', cookie: secret, headerToken: mask(secret), trustedOrigins: ['https://mrecom.vn'] }
    expect(checkCsrf({ ...base, origin: 'https://mrecom.vn' })).toBeNull()
    expect(checkCsrf({ ...base, method: 'GET' })).toBeNull()
    expect(checkCsrf({ ...base, origin: 'https://evil.example' })).toBe('Origin checking failed - https://evil.example does not match any trusted origins.')
    expect(checkCsrf({ ...base })).toBe('Referer checking failed - no Referer.')
    expect(checkCsrf({ ...base, referer: 'https://mrecom.vn/x' })).toBeNull()
    expect(checkCsrf({ ...base, origin: 'https://mrecom.vn', headerToken: undefined })).toBe('CSRF token missing.')
    expect(checkCsrf({ ...base, origin: 'https://mrecom.vn', cookie: undefined })).toBe('CSRF cookie not set.')
    expect(checkCsrf({ ...base, origin: 'https://mrecom.vn', headerToken: mask(newSecret()) })).toBe("CSRF token from the 'X-Csrftoken' HTTP header incorrect.")
    expect(checkCsrf({ ...base, origin: 'https://mrecom.vn', headerToken: 'short' })).toBe("CSRF token from the 'X-Csrftoken' HTTP header has incorrect length.")
  })
})
