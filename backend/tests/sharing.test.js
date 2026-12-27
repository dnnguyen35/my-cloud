import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sharingService } from '../src/services/sharing.js'

function setup() {
  const user = { id: 1, status: 'active', driveAccessState: 'granted', authVersion: 1 }
  const folder = {
    driveFileId: 'album', isFolder: true, inScope: true, autoShareNew: true,
    shareToken: 'album-link', permissionState: 'active',
  }
  const file = {
    id: 1, isFolder: false, driveFileId: 'photo', parentDriveId: 'album', inScope: true, mimeType: 'image/jpeg',
    shareToken: null, albumSourceId: null, permissionState: 'private',
  }
  const item = {
    id: 'photo', name: 'a.jpg', mimeType: file.mimeType, parents: ['album'],
    capabilities: { canShare: true }, copyRequiresWriterPermission: false,
  }
  const grants = []
  const writes = []
  const drive = {
    root: 'root',
    folder: async () => ({ id: 'album', name: 'Album', mimeType: 'application/vnd.google-apps.folder' }),
    get: async () => ({ ...item }),
    check: async () => ({ ...item }),
    permissions: async () => grants,
    request: async (path, query, method, body) => {
      writes.push(method)
      if (method === 'PATCH') Object.assign(item, body)
      if (method === 'POST') {
        assert.equal(item.copyRequiresWriterPermission, true)
        grants.push({ ...body, id: 'managed', permissionDetails: [{ inherited: false }] })
        return { id: 'managed' }
      }
      if (method === 'DELETE') {
        assert.equal(path, 'files/photo/permissions/managed')
        grants.length = 0
      }
    },
  }
  const files = {
    get: async (id) => ({ ...(id === 'album' ? folder : file) }),
    update: async (_, patch) => Object.assign(file, patch),
    updateJob: async (row, patch) => {
      if (row.shareJob?.revision !== file.shareJob?.revision) return false
      Object.assign(file, patch)
      return true
    },
    hasFreshJobs: async () => false,
    pending: async () => ['granting', 'revoking'].includes(file.permissionState) ? [file] : [],
    byToken: async (token) => [folder, file].find((row) => row.shareToken === token),
    publicChildren: async () => [file],
    setShare: async (_, token) => Object.assign(file, {
      shareToken: token, permissionState: 'revoking', shareJob: { revision: 'off' },
    }),
    shareCounts: async () => ({ pending: 1 }),
    rotate: async (_, previous, token) => {
      assert.equal(previous, file.shareToken)
      file.shareToken = token
    },
  }
  const sharing = sharingService({
    config: { PUBLIC_LINKS_ENABLED: true, FRONTEND_ORIGIN: 'https://test.invalid' },
    users: { byId: async () => user }, files, drive,
  })
  return { user, folder, file, item, grants, writes, drive, sharing }
}

test('moving out drops album access, preserves a direct link and revokes its final grant on retry', async () => {
  const { user, file, item, writes, drive, sharing } = setup()
  file.shareToken = 'direct'
  await sharing.enqueue(file, user)
  await sharing.processJobs()
  assert.equal((await sharing.view('album-link', 1, 30)).children.length, 1)
  await sharing.thumbnail('album-link', file.driveFileId)
  item.parents = ['other']
  await assert.rejects(sharing.thumbnail('album-link', file.driveFileId))
  file.parentDriveId = 'other'
  await sharing.enqueue(file, user)
  await sharing.processJobs()
  assert.equal(file.albumSourceId, null)
  const rotated = await sharing.change('photo', { enabled: true, regenerate: true }, user)
  await assert.rejects(sharing.view('direct', 1, 30))
  assert.equal((await sharing.view(rotated.shareToken, 1, 30)).item.id, 'photo')
  assert.deepEqual(writes, ['PATCH', 'POST'])
  const request = drive.request
  drive.request = async () => { throw Error('timeout') }
  await sharing.change('photo', { enabled: false }, user)
  await assert.rejects(sharing.view(rotated.shareToken, 1, 30))
  assert.equal((await sharing.processJobs()).failed, 1)
  assert.equal(file.permissionState, 'revoking')
  drive.request = request
  await sharing.processJobs()
  assert.equal(file.permissionState, 'private')
  assert.deepEqual(writes, ['PATCH', 'POST', 'DELETE'])
})

test('a grant finishing after disable is recorded and removed before activation', async () => {
  const { user, file, folder, drive, writes, sharing } = setup()
  folder.shareToken = null
  file.shareToken = 'direct'
  const request = drive.request
  drive.request = async (...args) => {
    const result = await request(...args)
    if (args[2] === 'POST') {
      await sharing.change('photo', { enabled: false }, user)
      assert.equal((await sharing.processJobs()).more, true)
    }
    return result
  }
  await sharing.enqueue(file, user)
  await sharing.processJobs()
  assert.deepEqual(writes, ['PATCH', 'POST', 'DELETE'])
  assert.equal(file.permissionState, 'private')
  assert.equal(file.appPermissionId, null)
})

test('inherited and unknown grants are never adopted or removed, revoked actors cannot grant', async () => {
  for (const kind of ['unknown', 'inherited', 'revoked']) {
    const { user, file, grants, writes, sharing } = setup()
    await sharing.enqueue(file, user)
    if (kind === 'revoked') user.authVersion++
    else {
      if (kind === 'inherited') file.appPermissionId = 'external'
      grants.push({
        id: 'external', type: 'anyone', role: 'reader', allowFileDiscovery: false,
        permissionDetails: [{ inherited: kind === 'inherited' }],
      })
    }
    assert.equal((await sharing.processJobs()).failed, 1)
    assert.equal(file.permissionState, 'review')
    assert.deepEqual(writes, [])
    await assert.rejects(sharing.thumbnail('album-link', 'photo'))
  }
})

test('a lost create response never authorizes deletion by guesswork or a false success', async () => {
  const { user, file, folder, drive, writes, sharing } = setup()
  file.shareToken = 'direct'
  folder.shareToken = null
  const request = drive.request
  drive.request = async (...args) => {
    const result = await request(...args)
    if (args[2] === 'POST') throw Error('response lost')
    return result
  }
  await sharing.enqueue(file, user)
  await sharing.processJobs()
  assert.equal(file.permissionState, 'review')
  await sharing.change('photo', { enabled: false }, user)
  assert.equal((await sharing.processJobs()).failed, 1)
  assert.equal(file.permissionState, 'revoking')
  assert.deepEqual(writes, ['PATCH', 'POST'])
})
