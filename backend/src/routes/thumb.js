import { z } from 'zod'
import { id } from './files.js'
const query = z.strictObject({ album: id.optional() })
const maximum = 128 * 1024
export function thumbnails(api, { drive, config, sendThumbnail }) {
  api.get('/files/:id/thumb-link', async (req, res) => {
    if (!config.THUMB_BUDGET_BYTES) return res.sendStatus(204)
    const link = await drive.thumbnail(id.parse(req.params.id), query.parse(req.query).album)
    if (!link) return res.sendStatus(204)
    res.json({ ...link, owner: String(req.user.id), root: drive.root })
  })

  api.get('/files/:id/thumb', (req, res) =>
    sendThumbnail(res, id.parse(req.params.id), query.parse(req.query).album))
}

export function thumbnailSender({ files, drive, config }) {
  let active = 0
  return async function sendThumbnail(res, key, album, authorize) {
    if (active >= config.THUMB_CONCURRENCY || config.THUMB_BUDGET_BYTES < maximum)
      return res.sendStatus(204)
    active++
    const month = new Date().toISOString().slice(0, 7)
    let reserved = false,
      used = 0
    const controller = new AbortController()
    res.once('close', () => controller.abort())
    try {
      const link = await drive.thumbnail(key, album)
      if (!link || controller.signal.aborted) return res.sendStatus(204)
      reserved = await files.reserve(month, maximum, config.THUMB_BUDGET_BYTES)
      if (!reserved) return res.sendStatus(204)
      const response = await drive.fetchThumbnail(
        link.url,
        AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
      )
      const type = response.headers.get('content-type')
      if (
        !response.ok ||
        !['image/png', 'image/jpeg', 'image/webp'].includes(type) ||
        Number(response.headers.get('content-length')) > maximum
      ) {
        await response.body?.cancel()
        return res.sendStatus(204)
      }
      if (authorize) await authorize()
      res.type(type)
      if (!authorize && link.version) res.set('X-Thumbnail-Version', link.version)
      for await (const chunk of response.body) {
        if (used + chunk.length > maximum) {
          res.destroy()
          return
        }
        used += chunk.length
        res.write(chunk)
      }
      res.end()
    } catch (error) {
      controller.abort()
      if (!res.headersSent && !res.destroyed) res.sendStatus(authorize && error.status ? 403 : 204)
      else res.destroy()
    } finally {
      active--
      if (reserved) await files.refund(month, maximum - used).catch(() => {})
    }
  }
}
