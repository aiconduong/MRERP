// Port of documents_domain/tasks.py (Celery task "documents_domain.purge_expired_documents").
import { purge_expired_documents } from './services.js'

export const PURGE_EXPIRED_DOCUMENTS = 'documents_domain.purge_expired_documents'

/** @shared_task(name="documents_domain.purge_expired_documents") */
export async function purge_expired_documents_task(): Promise<number> {
  return purge_expired_documents()
}

/** Task name -> function, for the worker registry. */
export const tasks: Record<string, (...args: any[]) => Promise<unknown>> = { [PURGE_EXPIRED_DOCUMENTS]: purge_expired_documents_task }
