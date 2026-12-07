// Test double for bullmq.Queue (no Redis), shared by the worker tests.
import { DEFAULT_QUEUE, type JobData, type QueueLike } from './queue.js'

/** In-memory stand-in for bullmq.Queue (no Redis). */
export class FakeQueue implements QueueLike {
  added: { name: string; data: JobData; opts?: any }[] = []
  schedulers = new Map<string, { repeat: any; template: any }>()
  constructor(readonly name: string = DEFAULT_QUEUE) {}
  async add(name: string, data: JobData, opts?: any) { this.added.push({ name, data, opts }); return { id: String(this.added.length) } }
  async upsertJobScheduler(id: string, repeat: any, template?: any) { this.schedulers.set(id, { repeat, template }); return {} }
  async getJobSchedulers() { return [...this.schedulers.keys()].map(key => ({ key, id: key, name: this.schedulers.get(key)!.template?.name ?? key })) }
  async removeJobScheduler(id: string) { return this.schedulers.delete(id) }
}
