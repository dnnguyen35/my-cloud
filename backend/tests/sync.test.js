import test from 'node:test'
import assert from 'node:assert/strict'
import { syncService } from '../src/services/sync.js'

test('the last change wins and removing a folder hides its children without reactivating stale links', async () => {
  const rows = new Map([
    ['album', { isFolder: true, inScope: true, shareToken: 'old', autoShareNew: true }],
    ['child', { inScope: true, albumSourceId: 'album', appPermissionId: 'owned' }],
  ])
  let cursor
  const files = {
    state: async () => ({ drivePageToken: 'before' }),
    get: async (id) => rows.get(id),
    byParent: async () => [{ driveFileId: 'child' }],
    update: async (id, patch) => Object.assign(rows.get(id), patch),
    commit: async (items, progress) => {
      assert.deepEqual(items, [])
      cursor = progress.drivePageToken
    },
  }
  const drive = {
    root: 'root',
    request: async () => ({
      changes: [{ fileId: 'album', file: { id: 'album' } }, { fileId: 'album', removed: true }],
      newStartPageToken: 'after',
    }),
  }
  const sync = syncService({ drive, files, config: { SYNC_PAGE_SIZE: 100 } })
  assert.equal((await sync(true, {})).changedCount, 2)
  assert.equal(cursor, 'after')
  assert.equal(rows.get('album').autoShareNew, false)
  assert.equal(rows.get('album').shareToken, null)
  assert.equal(rows.get('child').inScope, false)
  assert.equal(rows.get('child').permissionState, 'revoking')
})

test('a failed root check leaves the initial scan pending and cannot advance to changes', async () => {
  const saved = []
  const files = {
    state: async () => ({}),
    commit: async (_, state) => saved.push(structuredClone(state)),
  }
  const drive = {
    root: 'storage',
    request: async () => ({ startPageToken: 'initial' }),
    folder: async () => { throw Object.assign(new Error('denied'), { status: 403 }) },
  }
  const sync = syncService({ drive, files, config: {} })
  await assert.rejects(sync(false, {}), { status: 403 })
  assert.deepEqual(saved, [{ scanProgress: { startPageToken: 'initial', queue: ['storage'] } }])
})
