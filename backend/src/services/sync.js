import { fields } from '../clients/google.js'
import { folderType, requireThat } from './policy.js'
export function syncService({ drive, files, config, sharing }) {
  let running = false,
    last = 0
  const eligible = (item) =>
    !item.shortcutDetails && item.mimeType !== 'application/vnd.google-apps.shortcut'
  async function hide(id) {
    let hidden = 0
    const seen = new Set(),
      queue = [id]
    while (queue.length) {
      const current = queue.pop()
      if (seen.has(current)) continue
      seen.add(current)
      const row = await files.get(current)
      if (!row) continue
      if (row.isFolder) queue.push(...(await files.byParent(current)).map((f) => f.driveFileId))
      hidden++
      await files.update(current, {
        autoShareNew: false,
        inScope: false,
        shareToken: null,
        albumSourceId: null,
        permissionState: row.appPermissionId ? 'revoking' : 'private',
      })
    }
    return hidden
  }
  return async (force, user) => {
    requireThat(!running, 409, 'Đang đồng bộ.')
    running = true
    try {
      const state = await files.state()
      let scan = state.scanProgress,
        token = state.drivePageToken
      if (!scan && token && !force && Date.now() - last < 120000) return { changedCount: 0 }
      if (!scan && !token) {
        const { startPageToken } = await drive.request('changes/startPageToken')
        scan = { startPageToken, queue: [drive.root] }
        await files.commit([], { scanProgress: scan })
      }
      if (scan?.queue.length) {
        const parent = scan.queue[0]
        try {
          await drive.folder(parent)
        } catch (error) {
          if (parent === drive.root || ![403, 404].includes(error.status)) throw error
          await hide(parent)
          scan.queue.shift()
          delete scan.page
          await files.commit([], { scanProgress: scan })
          return { more: true, changedCount: 1 }
        }
        const page = await drive.request('files', {
          q: "'" + parent + "' in parents",
          pageSize: config.SYNC_PAGE_SIZE,
          pageToken: scan.page,
          fields: 'nextPageToken,files(' + fields + ')',
        })
        const items = page.files.filter(eligible)
        requireThat(items.every((item) => item.id !== drive.root && item.parents?.length === 1 &&
          item.parents[0] === parent), 409, 'Nội dung thư mục đã thay đổi. Hãy đồng bộ lại.')
        for (const file of items)
          if (file.mimeType === folderType && !file.trashed && !scan.queue.includes(file.id))
            scan.queue.push(file.id)
        scan.page = page.nextPageToken
        if (!scan.page) scan.queue.shift()
        const albumScan = config.PUBLIC_LINKS_ENABLED ? { parent, user } : undefined
        await files.commit(items, { scanProgress: scan }, albumScan)
        return { more: true, changedCount: items.length }
      }
      const page = await drive.request('changes', {
        pageToken: scan?.startPageToken || token,
        pageSize: config.SYNC_PAGE_SIZE,
        fields: 'nextPageToken,newStartPageToken,changes(removed,fileId,file(' + fields + '))',
      })
      const queue = []
      let changedCount = 0
      // A later move or removal on the same page supersedes earlier metadata.
      const changes = new Map(page.changes.map((change) => [change.fileId, change]))
      for (const [id, change] of changes) {
        if (id === drive.root) continue
        if (change.removed || !change.file || !eligible(change.file)) {
          changedCount += await hide(id)
          continue
        }
        let file
        try {
          file = await drive.check(id, { trash: true })
        } catch (e) {
          if (![403, 404].includes(e.status)) throw e
          changedCount += await hide(id)
          continue
        }
        const old = await files.get(id)
        const moved = !old?.inScope || old.parentDriveId !== file.parents?.[0] ||
          old.mimeType !== file.mimeType || old.isTrashed !== !!file.trashed
        if (file.mimeType === folderType && !file.trashed) queue.push(id)
        await files.save(file)
        changedCount++
        if (file.trashed && old?.shareToken) await files.setShare(id, null, old.isFolder, user, old.shareToken)
        if (moved || old?.albumSourceId || old?.appPermissionId || /^(image|video)\//.test(file.mimeType))
          await sharing.enqueue(await files.get(id), user)
      }
      token = page.nextPageToken || page.newStartPageToken
      const more = !!page.nextPageToken || queue.length > 0
      await files.commit([], {
        drivePageToken: token,
        scanProgress: more ? { startPageToken: token, queue } : null,
      })
      if (!more) last = Date.now()
      return { more, changedCount }
    } finally {
      running = false
    }
  }
}
