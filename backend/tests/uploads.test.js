import test from 'node:test'
import assert from 'node:assert/strict'
import { finishUpload, verifyUpload } from '../src/services/uploads.js'

const claim = {
  parentId: 'folder', target: 'new', size: 42, uploadId: 'receipt-id', name: 'Photo.jpg',
  replace: { id: 'old', version: '2' },
}
const photo = {
  id: 'new', name: claim.name, parents: ['folder'], size: '42', mimeType: 'image/jpeg',
  appProperties: { uploadId: claim.uploadId },
}

test('completion requires the signed file, upload marker, parent, size and active state', () => {
  for (const change of [
    { id: 'other' }, { parents: ['outside'] }, { size: '43' }, { trashed: true },
    { appProperties: { uploadId: 'different' } }, { shortcutDetails: {} },
  ]) assert.throws(() => verifyUpload({ ...photo, ...change }, claim), { status: 409 })
})

test('replacement preserves changed or shared files, cancellation and replay never trash a file', async () => {
  let old = { ...photo, id: 'old', version: '3' }
  const writes = []
  const rows = new Map()
  const ctx = {
    drive: {
      check: async (id) => id === 'old' ? old : photo,
      permissions: async () => [],
      request: async (path, _, method, body) => {
        assert.ok(rows.get('new')?.uploadedAt)
        writes.push({ path, method, body })
        return { ...old, ...body }
      },
    },
    files: {
      get: async (id) => rows.get(id),
      save: async (item, extra) => rows.set(item.id, { ...item, ...extra }),
    },
    sharing: { enqueue: async () => {} },
  }
  const complete = (cancel = false) => finishUpload(ctx, claim, {}, cancel)
  assert.ok((await complete()).keptBoth)
  old = { ...old, version: '2' }
  rows.clear()
  rows.set('old', { shareToken: 'shared' })
  assert.ok((await complete()).keptBoth)
  rows.clear()
  assert.ok((await complete(true)).keptBoth)
  await complete()
  assert.equal(writes.length, 0)
  rows.clear()
  await complete()
  await complete()
  assert.deepEqual(writes, [{ path: 'files/old', method: 'PATCH', body: { trashed: true } }])
})
