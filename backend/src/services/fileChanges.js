import { randomUUID } from 'node:crypto'
import { finishReplacement } from './uploads.js'
import { fields } from '../clients/google.js'
import { folderType, HttpError, requireThat, verifySession } from './policy.js'

const changed = 'Mục đã thay đổi. Hãy làm mới danh sách.'
const shared = 'Chưa thu hồi được quyền chia sẻ. Hãy kiểm tra trên Drive.'
const media = (item) => /^(image|video)\//.test(item.mimeType)

export async function checkDestination(drive, destination, source) {
  await drive.folder(destination, source)
  requireThat(!(await drive.permissions(destination)).some((p) => p.type === 'anyone' && !p.deleted),
    409, 'Thư mục đích đang có quyền công khai trên Drive.')
}

export async function verifyPrivate({ files, drive }, key) {
  const row = await files.get(key)
  requireThat(row?.inScope && !row.shareToken && !row.albumSourceId && !row.appPermissionId &&
    row.permissionState === 'private', 409, shared)
  requireThat(!(await drive.permissions(key)).some((p) => p.type === 'anyone' && !p.deleted), 409, shared)
}

export function fileChanges(ctx, availableName) {
  const { drive, files, users, sharing } = ctx
  const receipts = new Map()
  const authorize = async (user) => verifySession(await users.byId(user.id), {
    sub: String(user.id), auth_version: String(user.authVersion),
  })

  async function children(parent) {
    const items = []
    let pageToken
    do {
      const page = await drive.request('files', {
        q: "'" + parent + "' in parents", fields: 'nextPageToken,files(' + fields + ')',
        pageSize: 1000, pageToken,
      })
      for (const item of page.files) {
        requireThat(!item.shortcutDetails && item.parents?.[0] === parent, 409, changed)
        items.push(item)
      }
      pageToken = page.nextPageToken
    } while (pageToken)
    return items
  }

  async function tree(root) {
    const items = [root], seen = new Set()
    for (const item of items) {
      requireThat(!seen.has(item.id) && item.id !== drive.root)
      seen.add(item.id)
      if (item.mimeType === folderType) items.push(...await children(item.id))
    }
    return items
  }

  async function prepareTrash(items, user) {
    for (const item of items) {
      const row = await files.get(item.id)
      requireThat(row?.inScope && row.parentDriveId === item.parents[0], 409, changed)
      if (row.shareToken || row.albumSourceId || row.appPermissionId || row.permissionState !== 'private') {
        await authorize(user)
        await sharing.revokeForDeletion(item.id, user)
      }
      await verifyPrivate(ctx, item.id)
    }
  }

  async function apply(key, input, user, previous) {
    requireThat(key !== drive.root)
    const restore = input.trashed === false
    const item = await drive.check(key, { trash: restore })
    const parent = item.parents[0]
    requireThat(!!item.trashed === restore, 409, changed)
    if (previous) {
      requireThat(previous.version && previous.version === item.version && previous.parent === parent &&
        previous.trashed === !!item.trashed, 409, changed)
    }
    if (input.starred !== undefined) {
      await files.update(key, { isStarred: input.starred })
      return
    }
    const params = { fields }, body = {}
    if (input.name) body.name = input.name
    let destination = input.parentId ?? (restore ? parent : undefined)
    let privateRestore = false
    if (destination) {
      await checkDestination(drive, destination, key)
      const target = await files.get(destination)
      if (media(item) && target?.autoShareNew && target.shareToken) {
        if (restore) {
          // A subsequent Drive scan would republish a restored album child.
          destination = drive.root
          await checkDestination(drive, destination, key)
          privateRestore = true
        } else requireThat(input.allowShared, 409,
          'Đích là thư mục tự chia sẻ. Hãy kiểm tra lại trước khi chuyển.')
      }
    }
    if (input.parentId || privateRestore) {
      requireThat(parent !== destination, 409, 'Mục đã ở thư mục đích.')
      params.addParents = destination
      params.removeParents = parent
      requireThat(!input.replace || (item.mimeType !== folderType && input.replace.id !== key), 409)
      body.name = input.replace ? item.name : await availableName(drive, destination, previous?.name ?? item.name)
    }
    if (input.trashed !== undefined) {
      const items = await tree(item)
      if (restore) {
        for (const entry of items) await verifyPrivate(ctx, entry.id)
      } else await prepareTrash(items, user)
      const live = await drive.check(key, { trash: restore })
      requireThat(live.parents[0] === parent && !!live.trashed === restore &&
        (!previous || live.version === previous.version), 409, changed)
      if (item.mimeType === folderType) {
        const shape = (list) => list.map((f) => f.id + '/' + f.parents[0]).sort().join(',')
        requireThat(shape(items) === shape(await tree(live)), 409, changed)
      }
      body.trashed = input.trashed
    }
    await authorize(user)
    const updated = await drive.request('files/' + key, params, 'PATCH', body)
    requireThat(updated.id === key && updated.parents?.[0] === (destination ?? parent) &&
      !!updated.trashed === !!input.trashed, 409, changed)
    await files.save(updated)
    if (input.trashed !== undefined && item.mimeType === folderType) {
      // Drive keeps individually trashed descendants in the trash after a parent is restored.
      for (const entry of (await tree(updated)).slice(1)) await files.save(entry)
    }
    if (privateRestore) return { privateRestore: true }
    if (input.parentId) await sharing.enqueue(await files.get(key), user)
    if (input.parentId || input.trashed) {
      let keptBoth = false
      if (input.replace) {
        await authorize(user)
        const result = await finishReplacement(ctx, await drive.check(key),
          { parentId: destination, name: item.name, replace: input.replace })
        keptBoth = !!(result.keptBoth || result.uncertain)
      }
      const origin = input.parentId ? await files.get(parent) : null
      return {
        id: key, keptBoth, version: updated.version, parent: updated.parents[0], trashed: !!updated.trashed,
        name: item.name, shared: !!(input.parentId && media(item) && origin?.autoShareNew && origin.shareToken),
        reverse: input.parentId ? { parentId: parent } : { trashed: false },
      }
    }
  }

  async function batch(input, user) {
    const { action, parentId, allowShared } = input
    const actor = String(user.id) + ':' + user.authVersion
    const previous = receipts.get(actor)
    const undo = action === 'undo'
    if (undo) {
      requireThat(previous && previous.token === input.token && previous.expires > Date.now(),
        409, 'Đã hết thời gian hoàn tác.')
      receipts.delete(actor)
    }
    const change = {
      move: { parentId }, trash: { trashed: true }, restore: { trashed: false },
      star: { starred: true }, unstar: { starred: false },
    }[action]
    const tasks = undo ? previous.items : input.ids.map((id) => ({ id }))
    const succeeded = [], failed = [], items = [], restoredToRoot = []
    // Serialize tree and name changes. Independent star updates may run in pairs.
    const width = change?.starred !== undefined ? Math.min(ctx.config?.DRIVE_JOB_CONCURRENCY ?? 2, 2) : 1
    for (let i = 0; i < tasks.length; i += width) {
      await authorize(user)
      await Promise.all(tasks.slice(i, i + width).map(async (task) => {
        try {
          const replace = input.replacements?.find((entry) => entry.source === task.id)?.replace
          const result = await apply(task.id, { ...(undo ? task.reverse : change), allowShared, replace },
            user, undo ? task : undefined)
          if (result?.privateRestore) restoredToRoot.push(task.id)
          else if (result && !undo) items.push(result)
          succeeded.push(task.id)
        } catch (error) {
          failed.push({ id: task.id, message: error instanceof HttpError ? error.message :
            'Chưa xác định kết quả. Hãy đồng bộ lại kho.' })
        }
      }))
    }
    if (!items.length) return { succeeded, failed, restoredToRoot }
    const token = randomUUID()
    receipts.set(actor, { token, expires: Date.now() + 10000, items })
    setTimeout(() => {
      if (receipts.get(actor)?.token === token) receipts.delete(actor)
    }, 10000).unref()
    return { succeeded, failed, keptBoth: items.some((item) => item.keptBoth), undo: { token, shared: items.some((item) => item.shared) } }
  }
  return { apply, batch }
}
