import { delMany, getMany, keys, setMany, update } from 'idb-keyval'
import { z } from 'zod'
import { ApiError } from '../api/client'

export const session = z.object({
  sessionUri: z.url().nullable(), receipt: z.string(), target: z.string(), expires: z.number(),
})
export const conflict = z.object({
  id: z.string(), version: z.string(), replaceable: z.boolean(),
  modifiedTime: z.string().optional(), size: z.string().optional(),
})
const meta = z.object({
  name: z.string(), size: z.number(), lastModified: z.number(), parentId: z.string(),
  mimeType: z.string(), created: z.number(),
})
export const record = meta.extend({
  session: session.optional(),
  offset: z.number().int().nonnegative(),
  state: z.enum(['queued', 'sending', 'paused', 'pending_complete', 'cancelling']),
})
export type Saved = z.infer<typeof record>
export type Entry = { parentId: string; file: File }
export type Job = z.infer<typeof meta> & {
  key: string
  file?: File
  state: 'waiting' | 'paused' | 'error' | 'conflict' | 'done' | 'cancel' | 'cancelError' | 'select'
  info?: string
  choice?: 'keep' | { id: string; version: string }
  conflicts?: z.infer<typeof conflict>[]
}

const prefix = (owner: string) => 'upload:' + owner + '::'
export const matches = (job: Job, file: File) =>
  file.name === job.name && file.size === job.size && file.lastModified === job.lastModified

export async function restoreJobs(owner: string): Promise<Job[]> {
  const all = (await keys<string>()).filter((k) => typeof k === 'string' && k.startsWith('upload:'))
  const values = await getMany(all)
  const stale: string[] = []
  const jobs: Job[] = []
  all.forEach((key, index) => {
    const result = record.safeParse(values[index])
    if (!key.startsWith(prefix(owner)) || !result.success) return stale.push(key)
    const { session, state, offset, ...meta } = result.data
    if ((session?.expires ?? meta.created + 7 * 86400000) <= Date.now()) return stale.push(key)
    const pending = state === 'pending_complete' || meta.size === 0
    jobs.push({
      ...meta, key,
      state: state === 'cancelling' ? 'cancel' : pending ? 'paused' : 'select',
      info: pending ? 'Chờ xác nhận với Drive' : offset ? Math.floor(offset / meta.size * 100) + '%' : '',
    })
  })
  if (stale.length) await delMany(stale)
  return jobs.sort((a, b) => a.created - b.created)
}

export async function prepareJobs(owner: string, entries: Entry[]): Promise<Job[]> {
  const unique = new Map<string, Job>()
  for (const { parentId, file } of entries) {
    const { name, size, lastModified } = file
    const key = prefix(owner) + [parentId, name, size, lastModified].join('::')
    unique.set(key, {
      key, file, name, size, parentId, lastModified, created: Date.now(),
      mimeType: file.type || 'application/octet-stream', state: 'waiting',
    })
  }
  const jobs = [...unique.values()]
  if (jobs.length > 1000) throw new ApiError(400, 'Mỗi lần chỉ chọn tối đa 1.000 tệp.')
  const existing = await getMany([...unique.keys()])
  const additions: [string, Saved][] = []
  jobs.forEach((job, i) => {
    if (existing[i]) {
      const saved = record.parse(existing[i])
      job.created = saved.created
      if (saved.state === 'cancelling') job.state = 'cancel'
      return
    }
    const { name, size, lastModified, parentId, mimeType, created } = job
    additions.push([job.key, {
      name, size, lastModified, parentId, mimeType, created, state: 'queued', offset: 0,
    }])
  })
  if (additions.length) await setMany(additions)
  return jobs
}

// Never resurrect a session removed by logout or completion in another tab.
export function saveProgress(key: string, saved: Saved) {
  return update<Saved>(key, (current) => {
    if (!current || current.created !== saved.created ||
        (current.state === 'cancelling' && saved.state !== 'cancelling'))
      throw new ApiError(409, 'Phiên tải đã đóng.')
    return saved
  })
}

export function markStopped(key: string, cancel: boolean) {
  return update<Saved>(key, (saved) => {
    if (!saved) throw new Error('Upload no longer present')
    if (cancel) saved.state = 'cancelling'
    else if (saved.state !== 'pending_complete' && saved.state !== 'cancelling') saved.state = 'paused'
    return saved
  })
}

export type ResolveConflict = (name: string, matches: Job['conflicts']) => Promise<Job['choice']>
