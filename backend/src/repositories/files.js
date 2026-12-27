import { and, asc, desc, eq, sql, inArray, or, gte, lte, lt, like, isNotNull } from 'drizzle-orm'
import { files as f, syncState } from '../db/schema.js'
import { folderDetails, storageStats } from './storage.js'
import { randomUUID } from 'node:crypto'
import { folderType, requireThat } from '../services/policy.js'
const normalize = (s) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replaceAll('đ', 'd')
    .trim()
    .replace(/\s+/g, ' ')
export function metadata(file) {
  const pos = file.name.lastIndexOf('.')
  const isFolder = file.mimeType === folderType
  return {
    driveFileId: file.id,
    parentDriveId: file.parents?.[0] ?? null,
    name: file.name,
    searchName: normalize(file.name),
    fileExt:
      !isFolder && pos > 0 && pos < file.name.length - 1 ? file.name.slice(pos + 1).toLowerCase() : null,
    mimeType: file.mimeType,
    isFolder,
    isTrashed: !!file.trashed,
    inScope: true,
    createdAt: new Date(file.createdTime),
    sizeBytes: BigInt(file.size || 0),
    md5Checksum: file.md5Checksum ?? null,
  }
}
const shareJob = (user) => ({
  actor: String(user.id), version: String(user.authVersion), revision: randomUUID(),
})

export function fileStore(db) {
  const whereId = (id) => eq(f.driveFileId, id)
  const get = async (id) => (await db.select().from(f).where(whereId(id)))[0]
  const update = (id, values) => db.update(f).set(values).where(whereId(id))
  const byToken = async (token) => (await db.select().from(f).where(eq(f.shareToken, token)))[0]
  const byParent = (parent) =>
    db
      .select()
      .from(f)
      .where(and(eq(f.parentDriveId, parent), eq(f.inScope, true)))
  const save = async (file, extra = {}, tx = db) => {
    const row = { ...metadata(file), ...extra }
    await tx.insert(f).values(row).onDuplicateKeyUpdate({ set: row })
  }
  async function duplicatePaths(items, root, trash) {
    const folders = new Map()
    let ids = items.map((item) => item.parentId)
    // Load one level for the entire result page, including shared ancestors only once.
    for (let depth = 0; depth < 128; depth++) {
      const pending = [...new Set(ids)].filter((id) => id && id !== root && !folders.has(id))
      if (!pending.length) break
      const parents = await db
        .select({ id: f.driveFileId, parentId: f.parentDriveId, name: f.name })
        .from(f)
        .where(and(
          inArray(f.driveFileId, pending),
          eq(f.inScope, true),
          eq(f.isFolder, true),
          trash ? undefined : eq(f.isTrashed, false),
        ))
      for (const row of parents) folders.set(row.id, row)
      ids = parents.map((row) => row.parentId)
    }
    for (const item of items) {
      const names = []
      let id = item.parentId
      while (folders.has(id) && names.length < 128) {
        const parent = folders.get(id)
        names.push(parent.name)
        id = parent.parentId
      }
      item.path = [id === root ? 'Tệp của tôi' : '…', ...names.reverse()].join(' / ')
      delete item.parentId
    }
  }
  async function list(q, user, root) {
    const recent = q.view === 'recent'
    const conditions = [eq(f.inScope, true), eq(f.isTrashed, q.view === 'trash')]
    if (q.scope === 'current') conditions.push(eq(f.parentDriveId, q.parentId))
    if (q.view === 'starred' || q.starred) conditions.push(eq(f.isStarred, true))
    if (q.view === 'shared')
      conditions.push(or(isNotNull(f.shareToken), inArray(f.permissionState, ['revoking', 'review'])))
    if (q.shared) conditions.push(or(isNotNull(f.shareToken), isNotNull(f.albumSourceId)))
    if (q.q)
      conditions.push(
        sql`${f.searchName} LIKE ${'%' + normalize(q.q).replace(/[!%_]/g, '!$&') + '%'} ESCAPE '!'`,
      )
    if (q.type === 'folder') conditions.push(eq(f.isFolder, true))
    if (['image', 'video'].includes(q.type)) conditions.push(like(f.mimeType, q.type + '/%'))
    if (q.type === 'document')
      conditions.push(eq(f.isFolder, false), sql`${f.mimeType} NOT REGEXP '^(image|video)/'`)
    if (q.ext)
      conditions.push(
        inArray(
          f.fileExt,
          q.ext.split(',').map((s) => s.trim().toLowerCase().replace(/^\./, '')).filter(Boolean),
        ),
      )
    if (q.minBytes != null || q.maxBytes != null) conditions.push(eq(f.isFolder, false))
    if (q.minBytes != null) conditions.push(gte(f.sizeBytes, BigInt(q.minBytes)))
    if (q.maxBytes != null) conditions.push(lte(f.sizeBytes, BigInt(q.maxBytes)))
    if (q.createdFrom) conditions.push(gte(f.createdAt, new Date(q.createdFrom)))
    if (q.createdBefore) conditions.push(lt(f.createdAt, new Date(q.createdBefore)))
    const history = user.recentItems || []
    const opened = history.length
      ? sql`CASE ${f.driveFileId} ${sql.join(
          history.map((h) => sql`WHEN ${h.id} THEN ${h.time}`),
          sql.raw(' '),
        )} ELSE 0 END`
      : sql`0`
    if (recent)
      conditions.push(
        eq(f.isFolder, false),
        or(
          isNotNull(f.uploadedAt),
          inArray(
            f.driveFileId,
            history.map((h) => h.id),
          ),
        ),
      )
    if (q.duplicates) {
      conditions.push(isNotNull(f.md5Checksum), sql`${f.md5Checksum} <> ''`, eq(f.isFolder, false))
      const grouped = db
        .select({ hash: f.md5Checksum, size: f.sizeBytes })
        .from(f)
        .where(and(...conditions))
        .groupBy(f.md5Checksum, f.sizeBytes)
        .having(sql`COUNT(*)>1`)
      conditions.push(sql`(${f.md5Checksum},${f.sizeBytes}) IN ${grouped}`)
    }
    const where = and(...conditions)
    const order = recent
      ? [desc(sql`GREATEST(COALESCE(UNIX_TIMESTAMP(${f.uploadedAt})*1000,0),${opened})`)]
      : [
          desc(f.isFolder),
          {
            newest: desc(f.createdAt),
            oldest: asc(f.createdAt),
            name: asc(f.name),
            largest: desc(f.sizeBytes),
          }[q.sort],
        ]
    const total = await db.$count(f, where)
    const items = await db
      .select({
        id: f.driveFileId,
        checksum: f.md5Checksum,
        color: f.folderColor,
        coverId: f.coverDriveId,
        ...(q.duplicates && {
          parentId: f.parentDriveId,
          copies: sql`COUNT(*) OVER (PARTITION BY ${f.md5Checksum}, ${f.sizeBytes})`.mapWith(Number),
        }),
        name: f.name,
        mimeType: f.mimeType,
        isFolder: f.isFolder,
        size: f.sizeBytes,
        starred: f.isStarred,
        createdAt: f.createdAt,
        shareToken: f.shareToken,
        autoShareNew: f.autoShareNew,
        permissionState: f.permissionState,
        album: f.albumSourceId,
      })
      .from(f)
      .where(where)
      .orderBy(...order, asc(f.id))
      .limit(q.limit)
      .offset((q.page - 1) * q.limit)
    if (q.duplicates) await duplicatePaths(items, root, q.view === 'trash')
    return {
      items,
      pagination: { page: q.page, limit: q.limit, total, totalPages: Math.ceil(total / q.limit) },
    }
  }
  const state = async () => (await db.select().from(syncState).where(eq(syncState.id, 1)))[0]
  const commit = (items, progress, albumScan) =>
    db.transaction(async (tx) => {
      let parent
      if (albumScan) {
        ;[parent] = await tx.select({ id: f.driveFileId }).from(f)
          .where(and(whereId(albumScan.parent), eq(f.inScope, true), eq(f.isTrashed, false),
            eq(f.autoShareNew, true), isNotNull(f.shareToken))).for('update')
      }
      for (const file of items) await save(file, {}, tx)
      if (parent && items.length) {
        await tx.update(f).set({
          permissionState: 'granting',
          albumSourceId: parent.id,
          shareJob: shareJob(albumScan.user),
        }).where(and(
          inArray(f.driveFileId, items.map((item) => item.id)),
          eq(f.parentDriveId, parent.id), eq(f.isTrashed, false),
          sql`NOT (${f.albumSourceId} <=> ${parent.id})`,
          or(like(f.mimeType, 'image/%'), like(f.mimeType, 'video/%')),
        ))
      }
      await tx
        .update(syncState)
        .set({ ...progress, updatedAt: new Date() })
        .where(eq(syncState.id, 1))
    })
  const pending = (after) =>
    db.select().from(f)
      .where(and(
        inArray(f.permissionState, ['granting', 'revoking']),
        after ? sql`${f.id} > ${after}` : undefined,
      ))
      .orderBy(asc(f.id)).limit(21)
  async function hasFreshJobs() {
    const rows = await db.select({ id: f.id }).from(f).where(and(
      inArray(f.permissionState, ['granting', 'revoking']),
      sql`JSON_EXTRACT(${f.shareJob}, '$.failed') IS NULL`,
    )).limit(1)
    return rows.length > 0
  }
  async function updateJob(row, patch) {
    const [result] = await db.update(f).set(patch).where(and(
      whereId(row.driveFileId),
      eq(f.permissionState, row.permissionState),
      sql`JSON_UNQUOTE(JSON_EXTRACT(${f.shareJob}, '$.revision')) <=> ${row.shareJob?.revision ?? null}`,
    ))
    return result.affectedRows > 0
  }
  async function shareCounts(row) {
    const key = row.driveFileId
    const media = and(eq(f.parentDriveId, key), eq(f.inScope, true), eq(f.isTrashed, false),
      eq(f.isFolder, false), or(like(f.mimeType, 'image/%'), like(f.mimeType, 'video/%')))
    const [counts] = await db.select({
      total: sql`COUNT(*)`.mapWith(Number),
      succeeded: sql`COUNT(IF(${f.permissionState} = 'active', 1, NULL))`.mapWith(Number),
      pending: sql`COUNT(IF(${f.permissionState} IN ('granting','revoking') AND JSON_EXTRACT(${f.shareJob}, '$.failed') IS NULL, 1, NULL))`.mapWith(Number),
      failed: sql`COUNT(IF(${f.permissionState} = 'review' OR JSON_EXTRACT(${f.shareJob}, '$.failed') = true, 1, NULL))`.mapWith(Number),
    }).from(f).where(row.isFolder ? media : whereId(key))
    return counts
  }
  async function rotate(key, previous, token) {
    const [result] = await db.update(f).set({ shareToken: token })
      .where(and(whereId(key), eq(f.shareToken, previous), eq(f.inScope, true), eq(f.isTrashed, false)))
    requireThat(result.affectedRows === 1, 409, 'Liên kết đã thay đổi. Hãy làm mới danh sách.')
  }
  const publicChildren = (key, page, limit) =>
    db
      .select()
      .from(f)
      .where(
        and(
          eq(f.inScope, true),
          eq(f.isTrashed, false),
          eq(f.albumSourceId, key),
          eq(f.parentDriveId, key),
          eq(f.permissionState, 'active'),
        ),
      )
      .orderBy(asc(f.id))
      .limit(limit + 1)
      .offset((page - 1) * limit)
  const setShare = (key, token, folder, user, expected) =>
    db.transaction(async (tx) => {
      if (expected !== undefined) {
        const [current] = await tx.select({ token: f.shareToken }).from(f).where(whereId(key)).for('update')
        requireThat(current && current.token === expected, 409, 'Liên kết đã thay đổi. Hãy làm mới danh sách.')
      }
      const job = shareJob(user)
      await tx
        .update(f)
        .set({
          shareToken: token,
          autoShareNew: !!token && folder,
          permissionState: folder ? (token ? 'active' : 'private') :
            token ? 'granting' : sql`IF(${f.albumSourceId} IS NULL,'revoking','granting')`,
          shareJob: folder ? null : job,
        })
        .where(whereId(key))
      if (!folder) return
      if (token) {
        await tx
          .update(f)
          .set({ permissionState: 'granting', albumSourceId: key, shareJob: job })
          .where(
            and(
              eq(f.parentDriveId, key),
              eq(f.isTrashed, false),
              eq(f.inScope, true),
              or(like(f.mimeType, 'image/%'), like(f.mimeType, 'video/%')),
            ),
          )
      } else {
        await tx
          .update(f)
          .set({
            permissionState: sql`IF(${f.shareToken} IS NULL,'revoking','granting')`,
            albumSourceId: null,
            shareJob: job,
          })
          .where(eq(f.albumSourceId, key))
      }
    })
  const disableAll = () =>
    db
      .update(f)
      .set({
        shareToken: null,
        albumSourceId: null,
        autoShareNew: false,
        permissionState: sql`IF(${f.isFolder},'private','revoking')`,
        shareJob: null,
      })
      .where(or(isNotNull(f.shareToken), isNotNull(f.albumSourceId), isNotNull(f.appPermissionId)))
  const operation = (operationProgress) =>
    db.update(syncState).set({ operationProgress }).where(eq(syncState.id, 1))
  async function reserve(month, amount, budget) {
    return db.transaction(async (tx) => {
      const [state] = await tx
        .select({ month: syncState.thumbMonth, bytes: syncState.thumbBytes })
        .from(syncState)
        .where(eq(syncState.id, 1))
        .for('update')
      const next = (state.month === month ? state.bytes : 0n) + BigInt(amount)
      if (next > BigInt(budget)) return false
      await tx.update(syncState).set({ thumbMonth: month, thumbBytes: next }).where(eq(syncState.id, 1))
      return true
    })
  }
  const refund = (month, amount) =>
    db
      .update(syncState)
      .set({ thumbBytes: sql`thumb_bytes - ${amount}` })
      .where(
        and(
          eq(syncState.id, 1),
          eq(syncState.thumbMonth, month),
          gte(syncState.thumbBytes, BigInt(amount)),
        ),
      )
  return {
    stats: () => storageStats(db),
    details: (id) => folderDetails(db, id),
    reserve,
    refund,
    get,
    update,
    save,
    state,
    commit,
    list,
    operation,
    byParent,
    byToken,
    pending,
    hasFreshJobs,
    updateJob,
    rotate,
    shareCounts,
    setShare,
    publicChildren,
    disableAll,
  }
}
