import { randomBytes, randomUUID } from 'node:crypto'
import { albumEligible, folderType, requireThat, wantsPublic } from './policy.js'

const newToken = () => randomBytes(16).toString('base64url')
const available = (row) => row?.inScope && !row.isTrashed
const pending = (row) => ['granting', 'revoking'].includes(row?.permissionState)
const owned = (p, row) =>
  !!row.appPermissionId && p.id === row.appPermissionId && p.type === 'anyone' &&
  p.role === 'reader' && p.allowFileDiscovery === false && !p.deleted &&
  !!p.permissionDetails?.length && p.permissionDetails.every((d) => d.inherited === false)

export function sharingService(ctx) {
  const { config, files, drive, users } = ctx
  let working = false
  let cursor
  const concurrency = Math.min(2, config.DRIVE_JOB_CONCURRENCY ?? 2)
  const grants = async (key) => (await drive.permissions(key)).filter((p) => p.type === 'anyone')
  const parentOf = (row) => config.PUBLIC_LINKS_ENABLED && row.parentDriveId
    ? files.get(row.parentDriveId) : null

  async function actorValid(job) {
    const actor = job?.actor && await users.byId(job.actor)
    return actor?.status === 'active' && actor.driveAccessState === 'granted' &&
      String(actor.authVersion) === job.version
  }

  async function enqueue(row, user) {
    if (!row || row.isFolder) return
    const parent = await parentOf(row)
    const source = albumEligible(row, parent) ? parent.driveFileId : null
    if (!row.shareToken && !row.appPermissionId && !row.albumSourceId && !source) return
    await files.updateJob(row, {
      permissionState: config.PUBLIC_LINKS_ENABLED && wantsPublic(row, parent) ? 'granting' : 'revoking',
      albumSourceId: source,
      shareJob: { actor: String(user.id), version: String(user.authVersion), revision: randomUUID() },
    })
  }

  async function current(row) {
    const latest = await files.get(row.driveFileId)
    return latest?.permissionState === row.permissionState &&
      latest.shareJob?.revision === row.shareJob?.revision &&
      latest.parentDriveId === row.parentDriveId && latest.shareToken === row.shareToken &&
      latest.albumSourceId === row.albumSourceId && latest.inScope === row.inScope &&
      latest.isTrashed === row.isTrashed
  }

  async function reconcile(row) {
    const key = row.driveFileId
    const path = 'files/' + key + '/permissions'
    const parent = await parentOf(row)
    const source = albumEligible(row, parent) ? parent.driveFileId : null
    const grant = config.PUBLIC_LINKS_ENABLED && wantsPublic(row, parent)
    const finish = (values) => files.updateJob(row, { shareJob: null, ...values })
    const item = await drive.check(key, { trash: !grant })
    const all = await grants(key)
    // A timed-out create without a stored ID or an inherited grant requires manual review.
    requireThat(all.length === 0 || (all.length === 1 && owned(all[0], row)))
    if (!(await current(row))) return false
    if (!grant) {
      if (all.length) await drive.request(path + '/' + row.appPermissionId, {}, 'DELETE')
      requireThat(!(await grants(key)).length)
      return finish({ appPermissionId: null, permissionState: 'private', albumSourceId: null })
    }
    requireThat(await actorValid(row.shareJob))
    requireThat(
      item.capabilities?.canShare && (!item.appProperties?.uploadId || row.uploadedAt) &&
      item.parents[0] === row.parentDriveId &&
      (!source || albumEligible({ ...row, mimeType: item.mimeType }, parent)),
    )
    if (!item.copyRequiresWriterPermission) {
      await drive.request('files/' + key, { fields: 'id' }, 'PATCH', { copyRequiresWriterPermission: true })
      requireThat((await drive.get(key)).copyRequiresWriterPermission)
    }
    if (!(await current(row))) return false
    if (!all.length) {
      requireThat(await actorValid(row.shareJob))
      if (!(await current(row))) return false
      const created = await drive.request(path, { fields: 'id' }, 'POST', {
        type: 'anyone', role: 'reader', allowFileDiscovery: false,
      })
      requireThat(created?.id)
      // Retain provenance even when a newer revoke arrived during permissions.create.
      row.appPermissionId = created.id
      await files.update(key, { appPermissionId: created.id })
    }
    if (!(await current(row))) return false
    const confirmed = await grants(key)
    requireThat(confirmed.length === 1 && owned(confirmed[0], row))
    const live = await drive.check(key)
    if (!(await current(row))) return false
    if (!live.copyRequiresWriterPermission || live.parents[0] !== row.parentDriveId ||
        (source && !albumEligible({ ...row, mimeType: live.mimeType }, await parentOf(row))) ||
        !(await actorValid(row.shareJob))) {
      await drive.request(path + '/' + row.appPermissionId, {}, 'DELETE')
      requireThat(!(await grants(key)).length)
      await files.update(key, { appPermissionId: null })
      throw new Error('Sharing changed during verification')
    }
    return finish({ permissionState: 'active', albumSourceId: source })
  }

  async function processFile(key) {
    // A batch has one worker per distinct file. Re-read newer intent after every late write.
    for (let attempt = 0; attempt < 3; attempt++) {
      const row = await files.get(key)
      if (!pending(row)) return true
      try {
        if (await reconcile(row)) return true
      } catch {
        const saved = await files.updateJob(row, {
          permissionState: row.permissionState === 'revoking' ? 'revoking' : 'review',
          shareJob: { ...row.shareJob, failed: true },
        })
        if (saved) return false
      }
    }
    return false
  }

  async function processJobs() {
    if (working || ctx.jobs?.running) return { more: true, failed: 0, succeeded: 0 }
    working = true
    try {
      const rows = await files.pending(cursor)
      const batch = rows.slice(0, 20)
      let failed = 0
      for (let i = 0; i < batch.length; i += concurrency) {
        const results = await Promise.allSettled(
          batch.slice(i, i + concurrency).map((row) => processFile(row.driveFileId)),
        )
        const error = results.find((result) => result.status === 'rejected')
        if (error) throw error.reason
        failed += results.filter((result) => !result.value).length
      }
      cursor = rows.length > 20 ? batch.at(-1).id : undefined
      const more = !!cursor || await files.hasFreshJobs()
      return { more, failed, succeeded: batch.length - failed }
    } finally {
      working = false
    }
  }

  async function summary(key) {
    const row = await files.get(key)
    requireThat(config.PUBLIC_LINKS_ENABLED && key !== drive.root && available(row), 404)
    return {
      ...await files.shareCounts(row),
      shareToken: row.shareToken,
      album: row.albumSourceId,
      status: row.permissionState,
    }
  }

  async function change(key, { enabled, regenerate }, user) {
    requireThat(!ctx.jobs?.running, 409, 'Một tác vụ khác đang chạy.')
    requireThat(config.PUBLIC_LINKS_ENABLED || !enabled)
    requireThat(key !== drive.root)
    const row = await files.get(key)
    requireThat(row && (!enabled || available(row)), 404)
    if (enabled) {
      const live = await drive.check(key)
      requireThat((live.mimeType === folderType) === row.isFolder, 409, 'Hãy đồng bộ lại kho.')
    }
    if (regenerate) {
      requireThat(enabled && row.shareToken, 409, 'Liên kết đã bị tắt.')
      await files.rotate(key, row.shareToken, newToken())
    } else {
      const token = enabled ? row.shareToken || newToken() : null
      await files.setShare(key, token, row.isFolder, user, row.shareToken)
    }
    const latest = await files.get(key)
    const counts = await files.shareCounts(latest)
    return {
      ...counts,
      more: counts.pending > 0,
      album: latest.albumSourceId,
      shareToken: latest.shareToken,
      shareUrl: latest.shareToken ? config.FRONTEND_ORIGIN + '/s/' + latest.shareToken : null,
      status: latest.permissionState,
    }
  }

  async function verify(row, album) {
    requireThat(available(row) && row.permissionState === 'active' && row.appPermissionId, 404)
    if (album) requireThat(row.albumSourceId === album.driveFileId && albumEligible(row, album), 404)
    const item = await drive.check(row.driveFileId)
    requireThat(item.copyRequiresWriterPermission && (!item.appProperties?.uploadId || row.uploadedAt) &&
      (!album || (item.parents[0] === album.driveFileId && row.albumSourceId === album.driveFileId &&
        albumEligible({ ...row, mimeType: item.mimeType }, album))), 404)
    const all = await grants(item.id)
    requireThat(all.length === 1 && owned(all[0], row), 404)
    const latest = await files.get(item.id)
    requireThat(available(latest) && latest.permissionState === 'active' &&
      latest.appPermissionId === row.appPermissionId &&
      (!album || latest.albumSourceId === album.driveFileId), 404)
    return { name: item.name, id: item.id, mimeType: item.mimeType, size: item.size }
  }

  async function source(token) {
    requireThat(config.PUBLIC_LINKS_ENABLED, 404)
    const row = await files.byToken(token)
    requireThat(available(row) && row.permissionState === 'active', 404)
    return row
  }

  async function thumbnail(token, key) {
    const row = await source(token)
    requireThat(row.isFolder || row.driveFileId === key)
    const item = await verify(row.isFolder ? await files.get(key) : row, row.isFolder ? row : null)
    requireThat(/^(image|video)\//.test(item.mimeType))
    await source(token)
  }

  async function view(token, page, limit) {
    const row = await source(token)
    if (!row.isFolder) {
      const item = await verify(row)
      await source(token)
      return { item, children: [] }
    }
    const folder = await drive.folder(row.driveFileId)
    const candidates = await files.publicChildren(row.driveFileId, page, limit)
    const children = candidates.slice(0, limit)
    const results = []
    for (let i = 0; i < children.length; i += concurrency) {
      const pair = await Promise.all(children.slice(i, i + concurrency).map((child) => verify(child, row).catch(() => null)))
      results.push(...pair.filter(Boolean))
    }
    await source(token)
    return {
      item: { name: folder.name, id: row.driveFileId, mimeType: folder.mimeType },
      children: results, more: candidates.length > limit,
    }
  }
  async function revokeForDeletion(key, user) {
    const row = await files.get(key)
    requireThat(row?.inScope)
    if (row.isFolder) {
      await files.setShare(key, null, true, user, row.shareToken)
      return
    }
    requireThat(await files.updateJob(row, {
      shareToken: null, albumSourceId: null, permissionState: 'revoking',
      shareJob: { actor: String(user.id), version: String(user.authVersion), revision: randomUUID() },
    }), 409)
    requireThat(await processFile(key), 409, 'Chưa thu hồi được quyền trên Drive.')
  }
  return { get working() { return working }, change, revokeForDeletion, processJobs, view, enqueue, thumbnail, summary }
}
