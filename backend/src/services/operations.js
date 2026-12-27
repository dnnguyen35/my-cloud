import { randomBytes, createHash } from 'node:crypto'
import { finishReplacement } from './uploads.js'
import { checkDestination, verifyPrivate } from './fileChanges.js'
import { fields } from '../clients/google.js'
import { requireThat, folderType, verifySession } from './policy.js'
const token = () => randomBytes(18).toString('base64url')
const hash = (text) => createHash('sha256').update(text).digest('hex')
const actor = (user) => ({ userId: String(user.id), version: String(user.authVersion) })
export function operations({ files, drive, users, sharing }) {
  let running = false
  async function locked(fn) {
    requireThat(!running && !sharing.working, 409, 'Một tác vụ khác đang chạy.')
    running = true
    try {
      return await fn()
    } finally {
      running = false
    }
  }
  async function children(parent, trashed = false) {
    const all = []
    let pageToken
    do {
      const page = await drive.request('files', {
        q: "'" + parent + "' in parents" + (trashed ? '' : ' and trashed=false'),
        fields: 'nextPageToken,files(id,name,trashed,mimeType,parents,size,shortcutDetails,md5Checksum)',
        pageSize: 1000,
        pageToken,
      })
      all.push(...page.files)
      pageToken = page.nextPageToken
    } while (pageToken)
    return all
  }
  function fingerprint(item, parent) {
    return [item.id, parent, item.size || '0', item.mimeType, item.name, item.md5Checksum ?? null]
  }
  async function snapshot(ids) {
    const entries = [],
      seen = new Set()
    async function visit(parent, underTrash) {
      requireThat(!seen.has(parent))
      seen.add(parent)
      for (const item of await children(parent, true)) {
        requireThat(!item.shortcutDetails || !(underTrash || item.trashed), 409, 'Cần kiểm tra lối tắt trong thùng rác.')
        if (item.shortcutDetails) continue
        const trash = underTrash || item.trashed
        if (item.mimeType === folderType) await visit(item.id, trash)
        if (trash) entries.push(fingerprint(item, parent))
      }
    }
    if (ids) {
      const targets = new Set(ids)
      for (const id of ids) {
        requireThat(id !== drive.root)
        const item = await drive.check(id, { trash: true })
        requireThat(item.trashed, 409, 'Mục không còn trong thùng rác.')
        let parent = item.parents[0]
        const ancestors = new Set()
        while (parent !== drive.root && !targets.has(parent)) {
          requireThat(!ancestors.has(parent) && ancestors.size < 128)
          ancestors.add(parent)
          parent = (await drive.check(parent, { trash: true })).parents[0]
        }
        if (targets.has(parent)) continue
        if (item.mimeType === folderType) await visit(id, true)
        entries.push(fingerprint(item, item.parents[0]))
      }
    } else await visit(drive.root, false)
    return entries.sort((a, b) => a[0].localeCompare(b[0]))
  }
  async function preview(user, ids) {
    return locked(async () => {
      const job = (await files.state()).operationProgress
      requireThat(!job || job.status === 'confirm', 409, 'Đã có tác vụ đang chạy.')
      const entries = await snapshot(ids),
        confirmation = token()
      await files.operation({
        kind: 'trash',
        status: 'confirm', ids,
        ...actor(user),
        digest: hash(confirmation),
        expires: Date.now() + 120000,
        entries,
      })
      return {
        count: entries.length,
        bytes: entries.reduce((sum, e) => sum + BigInt(e[2]), 0n),
        confirmation,
      }
    })
  }
  async function copy(source, destination, user, name, allowShared, replace) {
    return locked(async () => {
      const existing = (await files.state()).operationProgress
      requireThat(!existing || existing.status === 'confirm', 409, 'Đã có tác vụ đang chạy.')
      requireThat(source !== drive.root)
      await checkDestination(drive, destination, source)
      const sourceFile = await drive.check(source)
      const dest = await files.get(destination)
      requireThat(allowShared || !dest?.autoShareNew || !/^(image|video)\//.test(sourceFile.mimeType),
        409, 'Thư mục đích đang tự chia sẻ. Hãy mở lại thư mục.')
      const job = {
        kind: 'copy',
        id: token(),
        ...actor(user),
        queue: [{ source, destination, name, allowShared, replace }],
        count: 0,
      }
      await files.operation(job)
      return execute(job, user)
    })
  }
  async function run(job, user) {
    const auth = { sub: String(user.id), auth_version: String(user.authVersion) }
    if (job.kind === 'trash' && job.entries.length) {
      verifySession(await users.byId(auth.sub), auth)
      const current = await snapshot(job.ids?.filter((id) => job.entries.some(([key]) => key === id)))
      requireThat(
        JSON.stringify(current) === JSON.stringify(job.entries),
        409,
        'Thùng rác đã thay đổi. Vui lòng xác nhận lại.',
      )
    }
    for (let i = 0; i < 20; i++) {
      verifySession(await users.byId(auth.sub), auth)
      if (job.kind === 'copy') {
        const task = job.queue[0]
        if (!task) break
        const { source, destination } = task
        const item = await drive.check(source)
        requireThat(!task.parent || item.parents?.[0] === task.parent, 409,
          'Mục nguồn đã được chuyển ra khỏi thư mục đang sao chép.')
        await checkDestination(drive, destination, source)
        const target = await files.get(destination)
        requireThat(task.allowShared || !target?.autoShareNew || !/^(image|video)\//.test(item.mimeType),
          409, 'Thư mục đích đang tự chia sẻ.')
        const props = { operationId: job.id, sourceId: source }
        const matches = []
        let pageToken
        do {
          const lookup = await drive.request('files', {
            q: `'${destination}' in parents and trashed=false` +
              ` and appProperties has { key='operationId' and value='${job.id}' }` +
              ` and appProperties has { key='sourceId' and value='${source}' }`,
            fields: 'nextPageToken,files(' + fields + ')', pageToken,
          })
          matches.push(...lookup.files)
          requireThat(matches.length < 2, 409, 'Cần kiểm tra bản sao trên Drive.')
          pageToken = lookup.nextPageToken
        } while (pageToken)
        verifySession(await users.byId(auth.sub), auth)
        const folder = item.mimeType === folderType
        const created =
          matches[0] ??
          (await drive.request(folder ? 'files' : 'files/' + source + '/copy', { fields }, 'POST', {
            parents: [destination],
            name: task.name || item.name,
            appProperties: props,
            ...(folder && { mimeType: folderType }),
          }))
        requireThat(created.parents?.[0] === destination && !created.trashed && !created.shortcutDetails &&
          created.id !== source && created.appProperties?.operationId === job.id &&
          created.appProperties?.sourceId === source, 409, 'Cần xác minh bản sao trên Drive.')
        await files.save(created)
        await sharing.enqueue(await files.get(created.id), user)
        if (task.replace) {
          verifySession(await users.byId(auth.sub), auth)
          const result = await finishReplacement({ drive, files }, await drive.check(created.id),
            { parentId: destination, name: task.name, replace: task.replace })
          job.keptBoth = !!(result.keptBoth || result.uncertain)
        }
        if (folder) {
          for (const child of await children(source))
            if (!child.shortcutDetails) job.queue.push({ source: child.id, parent: source, destination: created.id })
        }
        job.queue.shift()
      } else {
        if (!job.entries.length) break
        // Finish permission checks for the entire selection before deleting its first leaf.
        if (job.checking !== undefined) {
          const entry = job.entries[job.checking]
          const [key, parent] = entry
          const item = await drive.check(key, { trash: true })
          requireThat(key !== drive.root && item.trashed && item.parents[0] === parent)
          const row = await files.get(key)
          requireThat(row?.inScope)
          if (row.shareToken || row.albumSourceId || row.appPermissionId || row.permissionState !== 'private')
            await sharing.revokeForDeletion(key, user)
          await verifyPrivate({ files, drive }, key)
          if (++job.checking === job.entries.length) delete job.checking
          await files.operation(job)
          continue
        }
        const current = job.entries
        const parents = new Set(current.map((e) => e[1]))
        const entry = current.find((e) => !parents.has(e[0]))
        requireThat(entry)
        const [key, parent] = entry
        const item = await drive.check(key, { trash: true })
        requireThat(key !== drive.root && item.trashed && item.parents[0] === parent &&
          JSON.stringify(fingerprint(item, parent)) === JSON.stringify(entry))
        await verifyPrivate({ files, drive }, key)
        if (item.mimeType === folderType) requireThat(!(await children(key, true)).length)
        verifySession(await users.byId(auth.sub), auth)
        const live = await drive.check(key, { trash: true })
        requireThat(live.trashed && live.parents[0] === parent && live.version === item.version, 409,
          'Thùng rác đã thay đổi. Vui lòng xác nhận lại.')
        await drive.request('files/' + key, {}, 'DELETE')
        if (job.ids?.includes(key)) job.succeeded.push(key)
        await files.update(key, { inScope: false })
        job.entries = job.entries.filter((e) => e[0] !== key)
      }
      job.count++
      await files.operation(job)
    }
    const more = (job.queue || job.entries).length > 0
    if (!more) await files.operation(null)
    return { operationId: job.id, count: job.count, more, keptBoth: job.keptBoth,
      ...(job.ids && { succeeded: job.succeeded, failed: [] }) }
  }
  async function execute(job, user) {
    try {
      return await run(job, user)
    } catch (error) {
      if (job.kind === 'trash') {
        if (error.status >= 500 || !error.status) {
          job.error = 'Đã tạm dừng dọn rác. Hãy kiểm tra lại trước khi tiếp tục.'
          await files.operation(job)
          throw error
        }
        await files.operation(null)
        if (job.ids && error.status !== 401) {
          const failed = job.ids.filter((id) => !job.succeeded.includes(id)).map((id) => ({
            id, message: 'Đã dừng xóa. Hãy đồng bộ và kiểm tra lại thùng rác.',
          }))
          return { operationId: job.id, count: job.count, more: false, succeeded: job.succeeded, failed }
        }
      } else {
        job.error = 'Chưa thể hoàn tất sao chép.'
        await files.operation(job)
      }
      throw error
    }
  }
  async function resume(user, { operationId, confirmation, ids }) {
    return locked(async () => {
      let job = (await files.state()).operationProgress
      requireThat(job && job.userId === String(user.id) && job.version === String(user.authVersion), 403)
      if (confirmation) {
        requireThat(
          job.status === 'confirm' && JSON.stringify(ids) === JSON.stringify(job.ids) && job.expires > Date.now() && job.digest === hash(confirmation),
          409,
          'Yêu cầu xác nhận lại.',
        )
        job = { kind: 'trash', id: token(), ids, checking: 0, succeeded: [], entries: job.entries, count: 0, ...actor(user) }
        await files.operation(job)
      } else requireThat(job.id && job.id === operationId)
      return execute(job, user)
    })
  }
  return { copy, preview, resume, locked, get running() { return running } }
}
