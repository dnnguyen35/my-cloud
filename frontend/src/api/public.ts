import { z } from 'zod'
import { base } from './base'

const file = z.object({ id: z.string().regex(/^[\w-]+$/), name: z.string(), mimeType: z.string() })
const response = z.object({ item: file, children: z.array(file), more: z.boolean().optional() })

export type PublicShare = z.infer<typeof response>

export async function fetchShare(token: string, page: number, signal: AbortSignal) {
  if (!/^[\w-]{22}$/.test(token)) return null
  const res = await fetch(base + '/api/public/' + token + '?page=' + page, {
    credentials: 'omit',
    cache: 'no-store',
    signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
  })
  if ([403, 404, 410].includes(res.status)) return null
  if (!res.ok) throw Error()
  return response.parse(await res.json())
}
