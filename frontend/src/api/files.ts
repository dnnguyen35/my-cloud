import { z } from 'zod'

export const item = z.object({
  id: z.string(),
  color: z.string().regex(/^#[0-9a-f]{6}$/i).nullish(),
  coverId: z.string().nullish(),
  checksum: z.string().nullish(),
  copies: z.number().optional(),
  path: z.string().optional(),
  name: z.string(),
  mimeType: z.string(),
  isFolder: z.boolean(),
  size: z.string(),
  starred: z.boolean(),
  createdAt: z.string(),
  autoShareNew: z.boolean().optional(),
  shareToken: z.string().nullable(),
  permissionState: z.string(),
  album: z.string().nullable(),
})
export type Item = z.infer<typeof item>
export const listing = z.object({
  items: z.array(item),
  pagination: z.object({ total: z.number(), totalPages: z.number() }),
})
export type Listing = z.infer<typeof listing>
