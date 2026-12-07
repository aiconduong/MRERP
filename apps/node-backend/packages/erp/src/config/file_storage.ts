// Port of config/file_storage.py: small, shared attachment validation and local-media storage service.
import { randomUUID } from 'node:crypto'
import { mkdirSync, realpathSync, statSync } from 'node:fs'
import { open, readFile, unlink } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { ApiError, type Out, type UploadedFile, rawResponse, validationError } from '@mrerp/core'
import { settings } from './settings.js'

export const MAX_FILE_SIZE = 10 * 1024 * 1024
export const MAX_FILES_PER_PARENT = 5
export const ALLOWED_EXTENSIONS: Record<string, Set<string>> = {
  '.jpg': new Set(['image/jpeg']),
  '.jpeg': new Set(['image/jpeg']),
  '.png': new Set(['image/png']),
  '.webp': new Set(['image/webp']),
  '.gif': new Set(['image/gif']),
  '.pdf': new Set(['application/pdf']),
  '.txt': new Set(['text/plain']),
  '.csv': new Set(['text/csv', 'application/vnd.ms-excel', 'text/plain']),
  '.docx': new Set(['application/vnd.openxmlformats-officedocument.wordprocessingml.document']),
  '.xlsx': new Set(['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']),
  '.pptx': new Set(['application/vnd.openxmlformats-officedocument.presentationml.presentation']),
  '.zip': new Set(['application/zip', 'application/x-zip-compressed']),
}
export const BLOCKED_PREFIXES = ['<html', '<!doctype html', '<script', '<?xml'].map(s => Buffer.from(s))

/** mimetypes.guess_type for the extensions this module accepts (used only when the upload has no content type). */
const GUESSED: Record<string, string> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif',
  '.pdf': 'application/pdf', '.txt': 'text/plain', '.csv': 'text/csv', '.zip': 'application/zip',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}

/** FileNotFoundError raised by protected_file_response (callers turn it into Http404). */
export class FileNotFoundError extends Error {}

const fail = (message: string) => validationError({ attachments: message })

/** pathlib suffix: the last ".xxx" unless the dot is the first or last character. */
function suffix(name: string): string {
  const i = name.lastIndexOf('.')
  return i > 0 && i < name.length - 1 ? name.slice(i) : ''
}

/** bytes.lstrip() (ASCII whitespace) + bytes.lower() (ASCII only). */
function prefixOf(data: Buffer): Buffer {
  const head = data.subarray(0, 512)
  let i = 0
  while (i < head.length && [0x20, 0x09, 0x0a, 0x0d, 0x0b, 0x0c].includes(head[i])) i++
  const out = Buffer.from(head.subarray(i))
  for (let j = 0; j < out.length; j++) if (out[j] >= 0x41 && out[j] <= 0x5a) out[j] += 0x20
  return out
}

export function _safe_name(name: string): string {
  const base = name.includes('/') ? '' : (name === '.' ? '' : name)
  const value = base.trim()
  if (!value || value !== name || name.includes('..') || name.includes('/') || name.includes('\\')) {
    throw fail('Tên file không hợp lệ.')
  }
  return Array.from(value).slice(0, 240).join('')
}

const declaredType = (f: UploadedFile) => (f.mimetype ?? '').split(';')[0].trim()

/**
 * any_type (Yêu cầu chính thức, user 01/12/2026: "người ta muốn gửi gì lên kệ người ta"): empty files and any
 * type are accepted. A file that fails the type/content checks is kept as application/octet-stream, so it is only
 * ever downloaded (attachment + nosniff), never shown inline. Name and size limits still apply.
 */
export function validate_upload(uploaded_file: UploadedFile, o: { max_file_size?: number; any_type?: boolean } = {}): [string, string, string] {
  const max_file_size = o.max_file_size ?? MAX_FILE_SIZE
  const original_name = _safe_name(uploaded_file.filename)
  const size = uploaded_file.data.length
  if (o.any_type) {
    if (size < 0 || size > max_file_size) throw fail(`Mỗi file không quá ${Math.floor(max_file_size / (1024 * 1024))} MB.`)
    try {
      if (size === 0) throw validationError('empty')
      return validate_upload(uploaded_file, { max_file_size })
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 400) throw e
      return [original_name, '.bin', 'application/octet-stream'] // stored as .bin; the name keeps its own type
    }
  }
  const extension = suffix(original_name).toLowerCase()
  if (!(extension in ALLOWED_EXTENSIONS)) throw fail(`Loại file ${extension || '(không có đuôi)'} không được hỗ trợ.`)
  if (size <= 0 || size > max_file_size) {
    const limit_mb = Math.floor(max_file_size / (1024 * 1024))
    throw fail(`Mỗi file phải lớn hơn 0 byte và không quá ${limit_mb} MB.`)
  }
  const declared = (declaredType(uploaded_file) || GUESSED[suffix(original_name)] || GUESSED[suffix(original_name).toLowerCase()] || '').toLowerCase()
  if (!ALLOWED_EXTENSIONS[extension].has(declared)) throw fail('MIME của file không khớp loại file được phép.')
  const prefix = prefixOf(uploaded_file.data)
  const starts = (p: string | Buffer) => prefix.subarray(0, Buffer.from(p as any).length).equals(Buffer.from(p as any))
  if (BLOCKED_PREFIXES.some(p => starts(p)) || prefix.includes(Buffer.from('<svg'))) throw fail('Nội dung HTML, script hoặc SVG không được phép.')
  if (extension === '.pdf' && !starts('%pdf-')) throw fail('Nội dung PDF không hợp lệ.')
  if (extension === '.png' && !starts(Buffer.from([0x89, 0x70, 0x6e, 0x67, 0x0d, 0x0a, 0x1a, 0x0a]))) throw fail('Nội dung PNG không hợp lệ.')
  if ((extension === '.jpg' || extension === '.jpeg') && !starts(Buffer.from([0xff, 0xd8, 0xff]))) throw fail('Nội dung JPEG không hợp lệ.')
  if (['.zip', '.docx', '.xlsx', '.pptx'].includes(extension) && !starts('pk')) throw fail('Nội dung ZIP/Office không hợp lệ.')
  if (extension === '.gif' && !(starts('gif87a') || starts('gif89a'))) throw fail('Nội dung GIF không hợp lệ.')
  if (extension === '.webp' && !(starts('riff') && prefix.subarray(8, 12).equals(Buffer.from('webp')))) throw fail('Nội dung WebP không hợp lệ.')
  if ((extension === '.txt' || extension === '.csv') && prefix.includes(0)) throw fail('File văn bản chứa dữ liệu nhị phân không hợp lệ.')
  return [original_name, extension, declared]
}

export interface StoredFile { original_name: string; storage_key: string; content_type: string; size: number }

export async function save_upload(uploaded_file: UploadedFile, namespace: string, o: { max_file_size?: number; any_type?: boolean } = {}): Promise<StoredFile> {
  const [original_name, extension, content_type] = validate_upload(uploaded_file, o)
  const relative_path = `${namespace.replace(/\/+$/, '')}/${randomUUID().replace(/-/g, '')}${extension}`
  const absolute_path = join(settings().MEDIA_ROOT, relative_path)
  mkdirSync(dirname(absolute_path), { recursive: true })
  const handle = await open(absolute_path, 'wx')
  try { await handle.writeFile(uploaded_file.data) } finally { await handle.close() }
  return { original_name, storage_key: relative_path, content_type, size: uploaded_file.data.length }
}

/** Path.resolve(): symlinks of the existing part are followed. */
function resolvePath(p: string): string {
  const abs = resolve(p)
  try { return realpathSync(abs) } catch {
    try { return join(realpathSync(dirname(abs)), abs.slice(dirname(abs).length + 1)) } catch { return abs }
  }
}

function inside(root: string, target: string): boolean {
  return target !== root && target.startsWith(root.endsWith(sep) ? root : root + sep)
}

export async function delete_stored_file(storage_key: string): Promise<void> {
  const media_root = settings().MEDIA_ROOT
  const root = resolvePath(media_root)
  const target = resolvePath(join(media_root, storage_key))
  if (!inside(root, target)) return
  try { await unlink(target) } catch (e: any) { if (e?.code !== 'ENOENT') throw e }
}

/** Python urllib.parse.quote(value) (safe="/"), used for RFC 5987 file names. */
function quote(value: string): string {
  return Array.from(Buffer.from(value, 'utf8')).map(b => {
    const c = String.fromCharCode(b)
    return /[A-Za-z0-9_.\-~/]/.test(c) ? c : '%' + b.toString(16).toUpperCase().padStart(2, '0')
  }).join('')
}

/** django.utils.http.content_disposition_header */
export function content_disposition_header(as_attachment: boolean, filename: string): string {
  const disposition = as_attachment ? 'attachment' : 'inline'
  const isAscii = /^[\x00-\x7f]*$/.test(filename)
  const fileExpr = isAscii && /^[\t \x21-\x7e]*$/.test(filename)
    ? `filename="${filename.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
    : `filename*=utf-8''${quote(filename)}`
  return `${disposition}; ${fileExpr}`
}

export async function protected_file_response(storage_key: string, original_name: string, content_type: string): Promise<Out> {
  const media_root = settings().MEDIA_ROOT
  const root = resolvePath(media_root)
  const target = resolvePath(join(media_root, storage_key))
  let isFile = false
  try { isFile = statSync(target).isFile() } catch { isFile = false }
  if (!inside(root, target) || !isFile) throw new FileNotFoundError(storage_key)
  const body = await readFile(target)
  return rawResponse(200, body, content_type, {
    'content-length': String(body.length),
    'content-disposition': content_disposition_header(true, original_name),
    'x-content-type-options': 'nosniff',
    'cache-control': 'private, no-store',
  })
}
