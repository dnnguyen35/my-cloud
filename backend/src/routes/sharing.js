import { createHash } from 'node:crypto'
import { z } from 'zod'
import { rateLimit } from 'express-rate-limit'
import { id } from './files.js'

const tokenSchema = z.string().regex(/^[\w-]{22}$/)
export function publicRoutes(api, { sharing, sendThumbnail }) {
  api.use('/public', rateLimit({ windowMs: 60000, limit: 45 }))
  api.use('/public/:token', rateLimit({
    windowMs: 60000, limit: 120,
    keyGenerator: (req) => createHash('sha256').update(req.params.token).digest('hex'),
  }))
  api.get('/public/:token/thumb/:fileId', async (req, res) => {
    try {
      z.strictObject({}).parse(req.query)
      const token = tokenSchema.parse(req.params.token)
      const key = id.parse(req.params.fileId)
      const check = () => sharing.thumbnail(token, key)
      await check()
      return await sendThumbnail(res, key, undefined, check)
    } catch {
      res.sendStatus(403)
    }
  })
  api.get('/public/:token', async (req, res) => {
    try {
      const token = tokenSchema.parse(req.params.token)
      const { page, limit } = z
        .strictObject({
          page: z.coerce.number().int().positive().max(100000).default(1),
          limit: z.coerce.number().int().min(1).max(60).default(30),
        })
        .parse(req.query)
      res.json(await sharing.view(token, page, limit))
    } catch {
      res.status(404).json({ message: 'Liên kết này không còn dùng được.' })
    }
  })
}
export function sharingRoutes(api, { sharing }) {
  api.get('/files/:id/share', async (req, res) => {
    res.json(await sharing.summary(id.parse(req.params.id)))
  })
  api.post('/files/:id/share', async (req, res) => {
    const input = z
      .strictObject({
        enabled: z.boolean(),
        regenerate: z.boolean().default(false),
        autoShareNew: z.literal(true).optional(),
      })
      .parse(req.body)
    const result = await sharing.change(id.parse(req.params.id), input, req.user)
    res.status(result.more ? 202 : 200).json(result)
  })
  api.post('/share-jobs/continue', async (req, res) => {
    z.strictObject({}).parse(req.body)
    const result = await sharing.processJobs()
    res.status(result.more ? 202 : 200).json(result)
  })
}
