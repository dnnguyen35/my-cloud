import test from 'node:test'
import assert from 'node:assert/strict'
import { fileChanges } from '../src/services/fileChanges.js'
import { operations } from '../src/services/operations.js'
import { inside, folderType } from '../src/services/policy.js'

const user = { id: 1, status: 'active', driveAccessState: 'granted', authVersion: 1 }
function fixture() {
  const entries = new Map(['a', 'b', 'outside', 'target'].map((id) => [id, {
    id, name: id, version: '1', parents: [id === 'outside' ? 'elsewhere' : 'root'],
    mimeType: id === 'target' ? folderType : 'image/jpeg', trashed: false,
  }]))
  const deleted = []
  let state
  const files = {
    state: async () => ({ operationProgress: structuredClone(state) }),
    operation: async (job) => { state = structuredClone(job) },
    get: async (id) => ({ inScope: true, permissionState: 'private', parentDriveId: entries.get(id)?.parents[0] }),
    save: async () => {}, update: async () => {},
  }
  const drive = {
    root: 'root',
    check: (id, options) => inside(async (key) => structuredClone(entries.get(key) ?? {}), id, 'root', options),
    folder: (id, exclude) => drive.check(id, { exclude }),
    permissions: async () => [],
    request: async (path, params, method, body) => {
      const id = path.slice(6)
      if (method === 'DELETE') {
        deleted.push(id)
        entries.delete(id)
        return
      }
      const item = entries.get(id)
      if (params.addParents) item.parents = [params.addParents]
      Object.assign(item, body, { version: String(+item.version + 1) })
      return structuredClone(item)
    },
  }
  const ctx = { files, drive, users: { byId: async () => user }, sharing: { enqueue: async () => {} } }
  const changes = fileChanges(ctx, async (_, __, name) => name)
  return { ctx, entries, changes, jobs: operations(ctx), deleted }
}

test('undo reverses only successful moves whose Drive version and destination still match', async () => {
  const { changes, entries } = fixture()
  const result = await changes.batch({ action: 'move', ids: ['a', 'outside', 'b'], parentId: 'target' }, user)
  assert.deepEqual(result.succeeded, ['a', 'b'])
  assert.equal(result.failed[0].id, 'outside')
  entries.get('b').version = '4'
  const undo = { action: 'undo', token: result.undo.token }
  const reversed = await changes.batch(undo, user)
  assert.deepEqual(reversed.succeeded, ['a'])
  assert.deepEqual(entries.get('a').parents, ['root'])
  assert.deepEqual(entries.get('b').parents, ['target'])
  await assert.rejects(changes.batch(undo, user), { status: 409 })
})

test('trash stops on unverifiable permissions and undo never restores the failed item', async () => {
  const { changes, ctx, entries } = fixture()
  ctx.drive.permissions = async (id) => id === 'b' ? [{ type: 'anyone' }] : []
  const result = await changes.batch({ action: 'trash', ids: ['a', 'b'] }, user)
  assert.deepEqual(result.succeeded, ['a'])
  assert.equal(entries.get('b').trashed, false)
  await changes.batch({ action: 'undo', token: result.undo.token }, user)
  assert.equal(entries.get('a').trashed, false)
})

test('permanent deletion binds one confirmation to the actor, selection and unchanged trash', async () => {
  const { jobs, entries, deleted } = fixture()
  for (const item of entries.values()) item.trashed = true
  const ids = ['a']
  const { confirmation } = await jobs.preview(user, ids)
  const request = { ids, confirmation }
  await assert.rejects(jobs.resume({ ...user, id: 2 }, request))
  await assert.rejects(jobs.resume(user, { ids: ['b'], confirmation }))
  await assert.rejects(jobs.resume(user, { confirmation }))
  entries.get('a').trashed = false
  assert.equal((await jobs.resume(user, request)).failed.length, 1)
  assert.deepEqual(deleted, [])
  const next = { ids: ['b'], confirmation: (await jobs.preview(user, ['b'])).confirmation }
  assert.deepEqual((await jobs.resume(user, next)).succeeded, ['b'])
  await assert.rejects(jobs.resume(user, next))
  await assert.rejects(jobs.preview(user, ['outside']))
  assert.deepEqual(deleted, ['b'])
})

test('an interrupted copy resumes from durable intent without creating a second file', async () => {
  const { ctx, jobs } = fixture()
  let created, copies = 0
  ctx.drive.request = async (path, params, method, body) => {
    if (path === 'files') return { files: created ? [created] : [] }
    assert.equal(method, 'POST')
    assert.equal(path, 'files/a/copy')
    copies++
    created = { id: 'copy', ...body }
    throw new Error('response lost')
  }
  await assert.rejects(jobs.copy('a', 'target', user, 'a'), /response lost/)
  const { operationProgress } = await ctx.files.state()
  const resumed = await operations(ctx).resume(user, { operationId: operationProgress.id })
  assert.equal(resumed.more, false)
  assert.equal(copies, 1)
  assert.equal((await ctx.files.state()).operationProgress, null)
})

test('permanent deletion checks all permissions before deleting any selected file', async () => {
  const { ctx, jobs, entries, deleted } = fixture()
  entries.get('a').trashed = entries.get('b').trashed = true
  ctx.drive.permissions = async (id) => id === 'b' ? [{ type: 'anyone' }] : []
  const ids = ['a', 'b']
  const { confirmation } = await jobs.preview(user, ids)
  const result = await jobs.resume(user, { ids, confirmation })
  assert.equal(result.failed.length, 2)
  assert.deepEqual(deleted, [])
})

test('restoring a photo avoids automatically publishing it in its former album', async () => {
  const { changes, entries, ctx } = fixture()
  const item = entries.get('a')
  item.trashed = true
  item.parents = ['target']
  const get = ctx.files.get
  ctx.files.get = async (id) => id === 'target' ? { autoShareNew: true, shareToken: 'sample' } : get(id)
  const result = await changes.batch({ action: 'restore', ids: ['a'] }, user)
  assert.deepEqual(result.restoredToRoot, ['a'])
  assert.deepEqual(item.parents, ['root'])
  assert.equal(item.trashed, false)
})
