// Port of recruitment_domain/uploads.py: CV-only validation, isolated from other attachment policies.
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { open, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import JSZip from 'jszip'
import { type UploadedFile, validationError } from '@mrerp/core'
import { settings } from '../config/settings.js'

export interface CvMetadata { original_name: string; storage_key: string; content_type: string; size: number }

const MIME: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
}
const DOC_MAGIC = Buffer.from('d0cf11e0a1b11ae1', 'hex')

/** Path(name).suffix */
function suffix(name: string): string {
  const base = name.split('/').pop() ?? ''
  const i = base.lastIndexOf('.')
  return i > 0 && i < base.length - 1 ? base.slice(i) : ''
}

/** UploadedFile.content_type (Django keeps the type without its parameters). */
const contentType = (upload: UploadedFile) => (upload.mimetype ?? '').split(';')[0].trim()

export async function save_cv(upload: UploadedFile): Promise<CvMetadata> {
  const sfx = suffix(upload.filename).toLowerCase()
  const size = upload.data.length
  if (!(sfx in MIME) || size <= 0 || size > 10 * 1024 * 1024) {
    throw validationError({ cv: 'CV phải là PDF, DOC hoặc DOCX, lớn hơn 0 byte và tối đa 10 MB.' })
  }
  if (!new Set([MIME[sfx], 'application/octet-stream']).has(contentType(upload))) {
    throw validationError({ cv: 'Loại nội dung CV không hợp lệ.' })
  }
  const prefix = upload.data.subarray(0, 8)
  let valid = (sfx === '.pdf' && prefix.subarray(0, 5).equals(Buffer.from('%PDF-'))) || (sfx === '.doc' && prefix.equals(DOC_MAGIC))
  if (sfx === '.docx') {
    try {
      const archive = await JSZip.loadAsync(upload.data)
      const names = Object.keys(archive.files)
      valid = names.includes('word/document.xml') && names.includes('[Content_Types].xml')
    } catch {
      valid = false
    }
  }
  if (!valid) throw validationError({ cv: 'Nội dung CV không khớp định dạng file.' })
  const key = `recruitment/${randomUUID().replace(/-/g, '')}${sfx}`
  const target = join(settings().MEDIA_ROOT, key)
  mkdirSync(dirname(target), { recursive: true })
  try {
    const handle = await open(target, 'wx')
    try { await handle.writeFile(upload.data) } finally { await handle.close() }
  } catch (e) {
    await unlink(target).catch(() => {})
    throw e
  }
  const name = Array.from(upload.filename.replace(/\\/g, '/').split('/').pop() ?? '').slice(0, 240).join('')
  return { original_name: name, storage_key: key, content_type: MIME[sfx], size }
}
