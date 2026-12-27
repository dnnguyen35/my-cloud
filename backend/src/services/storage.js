import { folderType, requireThat } from './policy.js'

export function validCover(item, folderId) {
  return !!(item?.mimeType?.startsWith('image/') && !item.trashed && !item.shortcutDetails &&
    item.parents?.length === 1 && item.parents[0] === folderId)
}

export async function customizeFolder(drive, files, folder, input) {
  requireThat(folder.mimeType === folderType && folder.id !== drive.root)
  if (input.coverId) {
    const cover = await drive.check(input.coverId)
    requireThat(validCover(cover, folder.id), 409, 'Hãy chọn ảnh nằm trực tiếp trong thư mục này.')
  }
  await files.update(folder.id, {
    folderColor: input.color,
    coverDriveId: input.coverId,
  })
}

// One shared value per repository. Concurrent reads await the same request.
export function cachedRead(load, ttl) {
  let pending, expires = 0
  function read() {
    if (!pending || Date.now() >= expires) {
      expires = Infinity
      const request = Promise.resolve().then(load)
      pending = request
      request.then(
        () => { if (pending === request) expires = Date.now() + ttl },
        () => { if (pending === request) pending = undefined },
      )
    }
    return pending
  }
  read.invalidate = () => { pending = undefined }
  return read
}
