import { conflict, type ResolveConflict } from './uploadStore'
import { api, ApiError } from '../api/client'
import { z } from 'zod'

const folder = z.object({ id: z.string(), keptBoth: z.boolean().optional(), uncertain: z.boolean().optional() })
export async function createFolder(parentId: string, name: string, ask: ResolveConflict) {
  const result = await api('/folders', z.union([folder, z.object({ conflict: z.string(), matches: z.array(conflict) })]),
    { name, parentId })
  if ('id' in result) return result.id
  const choice = await ask(name, result.matches)
  if (!choice) return null
  const created = await api('/folders', folder, {
    name, parentId, keepBoth: choice === 'keep', replace: choice === 'keep' ? undefined : choice,
  })
  if (created.keptBoth || created.uncertain) alert('Đã tạo thư mục. Hãy kiểm tra lại bản cũ trong kho.')
  return created.id
}

export async function folderUpload(files: File[], root: string, ask: ResolveConflict) {
  const paths = files.map((file) => file.webkitRelativePath.split('/').slice(0, -1))
  if (paths.some((parts) => parts.length > 127 || parts.some((part) =>
    !part.trim() || part.length > 255 || ['..', '.'].includes(part.trim()) || part.includes('\\'),
  ))) throw new ApiError(400, 'Đường dẫn thư mục không hợp lệ.')
  const folders = new Map<string, string | null>()
  const queue = []
  for (const [i, file] of files.entries()) {
    let parentId: string | null = root
    for (const name of paths[i]) {
      const key: string = parentId + '/' + name
      if (!folders.has(key)) folders.set(key, await createFolder(parentId, name, ask))
      parentId = folders.get(key) ?? null
      if (!parentId) break
    }
    if (parentId) queue.push({ parentId, file })
  }
  return queue
}
