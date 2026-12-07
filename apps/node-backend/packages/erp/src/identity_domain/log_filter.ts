// Port of identity_domain/log_filter.py: redacts the OIDC callback query (code/state) from server access logs.

export interface LogRecordLike { msg: string; args?: unknown[] }

export class IdentityLogFilter {
  /** logging.Filter.filter: always keeps the record; rewrites its message when it names an OIDC path. */
  filter(record: LogRecordLike): boolean {
    const message = getMessage(record)
    if (message.includes('/api/v1/auth/oidc/')) {
      record.msg = message.replace(/(\/api\/v1\/auth\/oidc\/[^ ?]*)(\?[^ ]*)/g, '$1?[redacted]')
      record.args = []
    }
    return true
  }
}

/** LogRecord.getMessage(): msg % args for the %s placeholders used by django.server. */
export function getMessage(record: LogRecordLike): string {
  const args = record.args ?? []
  if (!args.length) return String(record.msg)
  let i = 0
  return String(record.msg).replace(/%[sd]/g, () => String(args[i++]))
}

/** Redacts one log line (for pino/fastify serializers). */
export function redact(line: string): string {
  const record = { msg: line, args: [] as unknown[] }
  new IdentityLogFilter().filter(record)
  return record.msg
}
