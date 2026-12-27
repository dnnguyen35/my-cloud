import { fields } from '../clients/google.js'
import { requireThat, folderType } from './policy.js'

export function verifyUpload(item, claim) {
  requireThat(
    item.id === claim.target && item.appProperties?.uploadId === claim.uploadId &&
    !item.trashed && !item.shortcutDetails && item.mimeType !== folderType &&
    item.parents?.length === 1 && item.parents[0] === claim.parentId &&
    String(item.size) === String(claim.size),
    409, 'Tệp trên Drive không khớp với phiên tải.',
  )
}

export async function findUpload(drive, claim) {
  let item
  try {
    item = await drive.get(claim.target)
  } catch (error) {
    if (error.status === 404) return null
    throw error
  }
  verifyUpload(item, claim)
  return item
}

export async function conflicts(drive, parentId, name) {
  const escaped = name.replace(/[\\']/g, "\\$&")
  const matches = []
  let pageToken
  do {
    const page = await drive.request('files', {
      q: `'${parentId}' in parents and trashed=false and name='${escaped}'`,
      fields: 'nextPageToken,files(id,mimeType,modifiedTime,size,version,shortcutDetails)',
      pageSize: 100, pageToken,
    })
    matches.push(...page.files)
    pageToken = page.nextPageToken
  } while (pageToken)
  return matches.map((file) => ({
    id: file.id,
    modifiedTime: file.modifiedTime,
    size: file.size,
    version: file.version,
    replaceable: !file.shortcutDetails && file.mimeType !== folderType,
  }))
}

export async function finishUpload(ctx, claim, user, cancelling) {
  const { drive, files, sharing } = ctx
  const item = await drive.check(claim.target)
  verifyUpload(item, claim)
  const existing = await files.get(item.id)
  const old = claim.replace
  if (!existing?.uploadedAt) {
    await files.save(item, { uploadedAt: new Date() })
    await sharing.enqueue(await files.get(item.id), user)
  }
  if (!old) return { id: item.id }

  return finishReplacement(ctx, item, claim, cancelling || !!existing?.uploadedAt)
}

// A replay or a late cancellation must never trash a file a second time.
export async function finishReplacement({ drive, files }, item, claim, keep = false) {
  const old = claim.replace
  const kept = { id: item.id, keptBoth: true }
  try {
    const previous = await drive.check(old.id, { trash: true })
    if (previous.trashed) return { id: item.id }
    if (keep || previous.id === item.id || item.trashed || item.parents?.[0] !== claim.parentId ||
        previous.mimeType === folderType || previous.parents[0] !== claim.parentId ||
        previous.version !== old.version || previous.name !== claim.name || item.name !== claim.name)
      return kept
    const row = await files.get(old.id)
    if (row?.shareToken || row?.albumSourceId || row?.appPermissionId ||
        (row?.permissionState && row.permissionState !== 'private') ||
        (await drive.permissions(old.id)).some((p) => p.type === 'anyone')) return kept
    const updated = await drive.request('files/' + old.id, { fields }, 'PATCH', { trashed: true })
    await files.save(updated)
    return { id: item.id }
  } catch {
    return { id: item.id, uncertain: true }
  }
}
