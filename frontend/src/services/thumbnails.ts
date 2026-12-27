import { delMany, get, keys, set } from 'idb-keyval'
import { z } from 'zod'
import { base } from '../api/base'
import { api } from '../api/client'

const link = z.object({
  url: z.url().refine((value) => /^https:\/\/lh\d+\.googleusercontent\.com\//.test(value)),
  owner: z.string(),
  root: z.string(),
  version: z.string().nullable(),
}).nullable()
const maximum = 128 * 1024

async function cachedThumbnail(key: string) {
  const stored = (await keys<string>()).find(
    (k) => typeof k === 'string' && k.startsWith('thumb:') && k.endsWith(key),
  )
  return stored ? get<Blob>(stored) : undefined
}

async function remember(key: string, blob: Blob) {
  await set('thumb:' + Date.now() + key, blob)
  const thumbnails = (await keys<string>()).filter((k) => typeof k === 'string' && k.startsWith('thumb:'))
  if (thumbnails.length > 120) await delMany(thumbnails.sort().slice(0, -120))
}

async function download(url: string, signal: AbortSignal, proxy = false) {
  const response = await fetch(url, {
    credentials: proxy ? 'include' : 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    cache: 'no-store',
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
  })
  if (proxy && response.status === 401) window.dispatchEvent(new Event('expired'))
  if (
    !response.ok ||
    !/^image\/(jpeg|png|webp)$/i.test(response.headers.get('content-type') ?? '') ||
    Number(response.headers.get('content-length')) > maximum
  ) {
    await response.body?.cancel()
    return
  }
  const blob = await response.blob()
  if (blob.size && blob.size <= maximum)
    return { blob, version: response.headers.get('X-Thumbnail-Version') }
}

export async function guestThumbnail(token: string, id: string, signal: AbortSignal) {
  const path = '/api/public/' + encodeURIComponent(token) + '/thumb/' + encodeURIComponent(id)
  return (await download(base + path, signal))?.blob
}

export async function loadThumbnail(id: string, signal: AbortSignal, album?: string) {
  const path = '/files/' + encodeURIComponent(id) + '/thumb'
  const query = album ? '?album=' + encodeURIComponent(album) : ''
  for (let attempt = 0; attempt < 2; attempt++) {
    signal.throwIfAborted()
    const info = await api(path + '-link' + query, link, undefined, 'GET', signal)
    if (!info) return
    const key = ':' + JSON.stringify([info.owner, info.root, id, info.version])
    if (info.version && !attempt) {
      const cached = await cachedThumbnail(key).catch(() => undefined)
      if (cached instanceof Blob) return cached
    }
    let image = await download(info.url, signal).catch(() => undefined)
    if (!image && !attempt) continue
    const direct = !!image
    image ??= await download(base + '/api' + path + query, signal, true)
    if (!image) return
    signal.throwIfAborted()
    if (info.version && (direct || image.version === info.version))
      void remember(key, image.blob).catch(() => {})
    return image.blob
  }
}
