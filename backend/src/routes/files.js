import { cachedRead, customizeFolder } from '../services/storage.js'
import { conflicts, finishReplacement } from '../services/uploads.js'
import { fileChanges, checkDestination } from '../services/fileChanges.js'
import { rateLimit } from 'express-rate-limit'
import { operations } from '../services/operations.js'
import { z } from 'zod'
import { syncService } from '../services/sync.js'
import { fields } from '../clients/google.js'
import { folderType, requireThat } from '../services/policy.js'
export const id = z.string().regex(/^[\w-]{1,128}$/).refine((value) => value !== 'root')
export const name = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .refine((n) => !['.', '..'].includes(n) && !n.includes('/'))
const ids = z.array(id).min(1).max(100).refine((values) => new Set(values).size === values.length)
  .transform((values) => values.sort())
const replacement = z.strictObject({ id, version: z.string().regex(/^\d+$/) })
const batchInput = z.discriminatedUnion('action', [
  z.strictObject({ action: z.enum(['star', 'unstar', 'trash', 'restore']), ids }),
  z.strictObject({ action: z.literal('move'), ids, parentId: id, allowShared: z.boolean().optional(),
    replacements: z.array(z.strictObject({ source: id, replace: replacement })).max(100).optional() }),
  z.strictObject({ action: z.literal('delete_permanent'), ids, confirmation: id }),
  z.strictObject({ action: z.literal('undo'), token: z.uuid(), allowShared: z.boolean().optional() }),
])
const flag = z
  .enum(['true', 'false'])
  .optional()
  .transform((v) => v === 'true')
const bytes = z.coerce.number().int().nonnegative().optional()
const query = z
  .strictObject({
    parentId: id.optional(),
    q: z.string().max(255).optional(),
    view: z.enum(['all', 'recent', 'shared', 'starred', 'trash']).default('all'),
    scope: z.enum(['current', 'all']).optional(),
    type: z.enum(['all', 'folder', 'document', 'image', 'video']).default('all'),
    sort: z.enum(['newest', 'oldest', 'largest', 'name']).default('newest'),
    ext: z.string().max(255).optional(),
    starred: flag,
    shared: flag,
    duplicates: flag,
    minBytes: bytes,
    maxBytes: bytes,
    createdFrom: z.iso.datetime().optional(),
    createdBefore: z.iso.datetime().optional(),
    page: z.coerce.number().int().positive().max(1000000).default(1),
    limit: z.coerce.number().int().min(1).max(200).default(60),
  })
  .refine(
    (q) =>
      !(
        q.minBytes > q.maxBytes ||
        (q.createdBefore && q.createdFrom && Date.parse(q.createdFrom) >= Date.parse(q.createdBefore))
      ),
  )
export async function availableName(drive, parent, requested) {
  const taken = new Set()
  let pageToken
  do {
    const page = await drive.request('files', {
      q: "'" + parent + "' in parents and trashed=false",
      fields: 'nextPageToken,files(name)',
      pageSize: 1000,
      pageToken,
    })
    for (const file of page.files) taken.add(file.name)
    pageToken = page.nextPageToken
  } while (pageToken)
  let candidate = requested,
    i = 1
  const dot = requested.lastIndexOf('.'),
    base = dot > 0 ? requested.slice(0, dot) : requested,
    ext = dot > 0 ? requested.slice(dot) : ''
  while (taken.has(candidate)) {
    const suffix = ' (' + i++ + ')'
    const ending = ext.length + suffix.length < 255 ? ext : ''
    candidate = base.slice(0, 255 - suffix.length - ending.length) + suffix + ending
  }
  return name.parse(candidate)
}
export function fileRoutes(api, ctx) {
  const { files, drive, users } = ctx
  const sync = syncService(ctx)
  const jobs = operations(ctx)
  ctx.jobs = jobs
  const changes = fileChanges(ctx, availableName)
  const stats = cachedRead(() => files.stats(), 60000)
  const quota = cachedRead(async () => {
    const result = await drive.request('about', { fields: 'storageQuota(usage,limit)' })
    return result.storageQuota
  }, 300000)
  api.use((req, res, next) => {
    const path = req.path
    if (req.method !== 'GET' && !path.endsWith('/open') && path !== '/sync') {
      res.once('finish', () => {
        if (res.statusCode >= 400) return
        stats.invalidate()
        if (path === '/uploads/complete' || path === '/trash/empty' ||
            path === '/files/batch' || req.method === 'DELETE' || path.endsWith('/copy') || path === '/operations/continue') quota.invalidate()
      })
    }
    next()
  })
  api.get('/stats', async (req, res) => res.json(await stats()))
  api.get('/quota', async (req, res) => res.json(await quota()))
  api.get('/files/:id/details', async (req, res) => {
    const key = id.parse(req.params.id)
    await drive.folder(key)
    const row = await files.get(key)
    requireThat(row?.inScope && row.isFolder && !row.isTrashed, 404)
    res.json(await files.details(key))
  })
  api.get('/operations', async (req, res) => {
    const job = (await files.state()).operationProgress
    if (!job?.id || job.userId !== String(req.user.id) || job.version !== String(req.user.authVersion))
      return res.json({ operationId: null })
    res.json({ operationId: job.id, count: job.count, error: job.error })
  })
  const reply = (res, job) => res.status(job.more ? 202 : 200).json(job)
  api.post('/files/conflicts', async (req, res) => {
    const { parentId, names } = z.strictObject({ parentId: id, names: z.array(name).min(1).max(100) }).parse(req.body)
    await drive.folder(parentId)
    const matches = []
    let pageToken
    do {
      const page = await drive.request('files', {
        q: "'" + parentId + "' in parents and trashed=false",
        fields: 'nextPageToken,files(id,name,mimeType,version,modifiedTime,size,shortcutDetails)', pageToken, pageSize: 1000,
      })
      for (const file of page.files) {
        if (names.includes(file.name)) matches.push({
          name: file.name, id: file.id, version: file.version, size: file.size, modifiedTime: file.modifiedTime,
          replaceable: !file.shortcutDetails && file.mimeType !== folderType,
        })
      }
      pageToken = page.nextPageToken
    } while (pageToken)
    res.json(matches)
  })
  api.post('/files/:id/copy', async (req, res) => {
    const key = id.parse(req.params.id)
    const { parentId, allowShared, replace } = z.strictObject({
      parentId: id, allowShared: z.boolean().optional(), replace: replacement.optional(),
    }).parse(req.body)
    await drive.folder(parentId, key)
    const item = await drive.check(key)
    requireThat(!replace || (item.mimeType !== folderType && replace.id !== key), 409)
    const target = replace ? item.name : await availableName(drive, parentId, item.name)
    reply(res, await jobs.copy(key, parentId, req.user, target, allowShared, replace))
  })
  api.post('/trash/preview', async (req, res) => {
    const input = z.strictObject({ ids: ids.optional() }).parse(req.body ?? {})
    res.json(await jobs.preview(req.user, input.ids))
  })
  api.post('/files/batch', rateLimit({
    limit: 30, windowMs: 60000, keyGenerator: (req) => String(req.user.id),
  }), async (req, res) => {
    const input = batchInput.parse(req.body)
    if (input.action === 'delete_permanent') return reply(res, await jobs.resume(req.user, input))
    res.json(await jobs.locked(() => changes.batch(input, req.user)))
  })
  api.delete('/files/:id', async (req, res) => {
    const key = id.parse(req.params.id)
    const { permanent } = z.strictObject({ permanent: flag }).parse(req.query)
    if (permanent) {
      const { confirmation } = z.strictObject({ confirmation: id }).parse(req.body)
      return reply(res, await jobs.resume(req.user, { confirmation, ids: [key] }))
    }
    await jobs.locked(() => changes.apply(key, { trashed: true }, req.user))
    res.sendStatus(204)
  })
  api.post('/trash/empty', async (req, res) => {
    const input = z.strictObject({ confirmation: id }).parse(req.body)
    reply(res, await jobs.resume(req.user, input))
  })
  api.post('/operations/continue', async (req, res) => {
    const input = z.strictObject({ operationId: id }).parse(req.body)
    reply(res, await jobs.resume(req.user, input))
  })
  api.post('/sync', async (req, res) => {
    const { force } = z.strictObject({ force: z.boolean().optional() }).parse(req.body ?? {})
    const result = await sync(force, req.user)
    if (result.changedCount) stats.invalidate()
    res.status(result.more ? 202 : 200).json(result)
  })
  api.get('/files', async (req, res) => {
    const q = query.parse(req.query)
    q.parentId ??= drive.root
    q.scope ??=
      q.view === 'all' &&
      !q.q &&
      q.type === 'all' &&
      !q.ext &&
      !q.duplicates &&
      !q.starred &&
      !q.shared &&
      !q.createdFrom &&
      !q.createdBefore &&
      q.minBytes == null &&
      q.maxBytes == null
        ? 'current'
        : 'all'
    if (q.scope === 'current' && q.parentId !== drive.root) {
      const parent = await files.get(q.parentId)
      requireThat(parent?.isFolder && parent.inScope && !parent.isTrashed)
    }
    res.json(await files.list(q, req.user, drive.root))
  })
  api.post('/files/:id/open', async (req, res) => {
    const item = await drive.check(id.parse(req.params.id))
    requireThat(item.mimeType !== folderType)
    await users.update(req.user.id, {
      recentItems: [
        { id: item.id, time: Date.now() },
        ...(req.user.recentItems || []).filter((i) => i.id !== item.id),
      ].slice(0, 100),
    })
    res.json({ webViewLink: item.webViewLink, webContentLink: item.webContentLink })
  })
  api.post('/folders', async (req, res) => {
    const input = z.strictObject({ parentId: id, name, keepBoth: z.boolean().optional(), replace: replacement.optional() }).parse(req.body)
    await checkDestination(drive, input.parentId)
    const filename = input.replace ? input.name : await availableName(drive, input.parentId, input.name)
    if (filename !== input.name && !input.keepBoth) return res.json({ conflict: filename, matches: await conflicts(drive, input.parentId, input.name) })
    const file = await drive.request('files', { fields }, 'POST', {
      parents: [input.parentId],
      name: filename,
      mimeType: folderType,
    })
    await files.save(file)
    const result = input.replace ? await finishReplacement(ctx, await drive.check(file.id), input) : {}
    res.status(201).json({ ...result, id: file.id, name: file.name })
  })
  api.patch('/files/:id', async (req, res) => {
    const key = id.parse(req.params.id)
    if (req.body?.color !== undefined || req.body?.coverId !== undefined) {
      const appearance = z.strictObject({
        color: z.string().regex(/^#[0-9a-f]{6}$/i).nullable().optional(),
        coverId: id.nullable().optional(),
      }).parse(req.body)
      await customizeFolder(drive, files, await drive.folder(key), appearance)
      return res.sendStatus(204)
    }
    const input = z
      .strictObject({
        name: name.optional(),
        starred: z.boolean().optional(),
        parentId: id.optional(),
        trashed: z.boolean().optional(),
      })
      .refine((v) => Object.keys(v).length === 1)
      .parse(req.body)
    await jobs.locked(() => changes.apply(key, input, req.user))
    res.sendStatus(204)
  })
}
