import { customizeFolder } from '../src/services/storage.js'
import { thumbnailUrl } from '../src/clients/google.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readConfig } from '../src/config/env.js'
import { accessService } from '../src/services/access.js'
import { checkDestination } from '../src/services/fileChanges.js'
import { wantsPublic, folderType, inside, verifySession, verifyLogin, accessDecision } from '../src/services/policy.js'
const user = {
  id: 1n,
  email: 'demo@gmail.com',
  googleSub: 'fixed',
  status: 'active',
  driveAccessState: 'granted',
  authVersion: 2n,
}
test('revoked sessions and reassigned email addresses stay blocked', () => {
  const session = { sub: '1', auth_version: '2' }
  verifySession(user, session)
  assert.throws(() => verifySession({ ...user, status: 'blocked' }, session))
  assert.throws(() => verifySession(user, { ...session, auth_version: '1' }))
  assert.throws(() => verifyLogin(user, { email: user.email, email_verified: true, sub: 'new' }))
})
test('preserve ownership and ambiguous external grants', () => {
  const owner = { emailAddress: user.email }
  assert.equal(accessDecision(user.email, [owner], []), 'owner')
  assert.equal(accessDecision(user.email, [], [{ ...owner, type: 'user', role: 'reader' }]), 'review')
})
test('reject cycles, moves into descendants and outside files', async () => {
  const get = async (id) => ({ id, parents: { a: ['root'], b: ['a'], loop: ['loop'] }[id] })
  assert.equal((await inside(get, 'b', 'root')).id, 'b')
  await assert.rejects(inside(get, 'b', 'root', { exclude: 'a' }))
  await assert.rejects(inside(get, 'loop', 'root'))
  await assert.rejects(inside(get, 'other', 'root'))
})
test('revocation depends on the last public source, not album membership alone', () => {
  const parent = {
    inScope: true,
    isFolder: true,
    shareToken: 'album',
    driveFileId: 'one',
    autoShareNew: true,
  }
  const child = { inScope: true, mimeType: 'image/jpeg', parentDriveId: 'one' }
  assert.equal(wantsPublic(child, parent), true)
  assert.equal(wantsPublic(child, { ...parent, shareToken: null }), false)
  assert.equal(wantsPublic({ ...child, shareToken: 'file' }, null), true)
  assert.equal(wantsPublic({ ...child, parentDriveId: 'other' }, parent), false)
  assert.equal(wantsPublic({ ...child, mimeType: 'application/pdf' }, parent), false)
})

test('storage credentials may only accompany trusted Drive thumbnail URLs', () => {
  const link = 'https://lh3.googleusercontent.com/example'
  assert.equal(thumbnailUrl(link), link)
  for (const url of [
    'https://lh3.googleusercontent.com.example.invalid/image',
    'https://lh3.googleusercontent.com@other.invalid/image',
    'http://lh3.googleusercontent.com/image',
    link + '?access_token=example',
  ]) assert.throws(() => thumbnailUrl(url))
})

test('an album cover requires a live image directly inside that album', async () => {
  const folder = { id: 'album', mimeType: folderType }
  const image = { id: 'pic', mimeType: 'image/jpeg', parents: [folder.id] }
  let current = image
  const drive = { root: 'root', check: async () => current }
  const writes = []
  const files = { update: async (id, values) => writes.push({ id, values }) }
  const apply = () => customizeFolder(drive, files, folder, { color: '#20a38a', coverId: 'pic' })
  for (const change of [
    { parents: ['other'] }, { trashed: true }, { shortcutDetails: {} }, { mimeType: 'video/mp4' },
  ]) {
    current = { ...image, ...change }
    await assert.rejects(apply, { status: 409 })
  }
  current = image
  await apply()
  assert.deepEqual(writes, [{ id: 'album', values: { folderColor: '#20a38a', coverDriveId: 'pic' } }])
})


test('blocking a member invalidates sessions first and preserves outside or inherited writers', async () => {
  const writer = { id: 'grant', emailAddress: user.email, type: 'user', role: 'writer' }
  const events = []
  const drive = {
    root: 'storage',
    get: async (id) => {
      events.push(id)
      return { id, mimeType: folderType, ownedByMe: true, owners: [{ emailAddress: 'owner@example.invalid' }] }
    },
    permissions: async () => [writer],
    request: async () => events.push('write'),
  }
  const states = []
  const access = accessService(drive, {
    revoke: async () => events.push('revoke'),
    update: async (_, patch) => states.push(patch.driveAccessState),
  })
  const member = { ...user, role: 'member' }
  await access.change(member, 'blocked')
  await assert.rejects(access.change({ ...member, drivePermissionId: writer.id }, 'blocked'), { status: 409 })
  writer.permissionDetails = [{ inherited: true }]
  await assert.rejects(access.change({ ...member, drivePermissionId: writer.id }, 'removed'), { status: 403 })
  assert.deepEqual(events, Array(3).fill(['revoke', 'storage', 'root']).flat())
  assert.deepEqual(states, ['granted', 'review', 'review'])
})

test('public or unverifiable destinations block file writes', async () => {
  const drive = { folder: async () => {}, permissions: async () => [{ type: 'anyone' }] }
  await assert.rejects(checkDestination(drive, 'album'), { status: 409 })
  drive.permissions = async () => { throw new Error('offline') }
  await assert.rejects(checkDestination(drive, 'album'), /offline/)
})

test('configuration rejects a shared signing secret, unsafe origins and the Drive root', () => {
  const origin = 'https://test.invalid'
  const env = {
    FRONTEND_ORIGIN: origin, GOOGLE_REDIRECT_URI: origin + '/api/auth/google/callback',
    ADMIN_EMAIL: ' Admin@example.invalid ', GOOGLE_ROOT_FOLDER_ID: 'storage',
    DATABASE_URL: 'mysql://local@localhost/example', GOOGLE_CLIENT_ID: 'example',
    GOOGLE_CLIENT_SECRET: 'example', GOOGLE_REFRESH_TOKEN: 'example',
    SESSION_SECRET: 'x'.repeat(32), UPLOAD_RECEIPT_SECRET: 'y'.repeat(32),
  }
  assert.equal(readConfig(env).ADMIN_EMAIL, 'admin@example.invalid')
  for (const change of [
    { GOOGLE_ROOT_FOLDER_ID: 'root' }, { UPLOAD_RECEIPT_SECRET: env.SESSION_SECRET },
    { GOOGLE_REDIRECT_URI: origin + '/wrong' },
    { FRONTEND_ORIGIN: 'ftp://localhost', GOOGLE_REDIRECT_URI: 'ftp://localhost/api/auth/google/callback' },
    { NODE_ENV: 'production', FRONTEND_ORIGIN: 'http://localhost',
      GOOGLE_REDIRECT_URI: 'http://localhost/api/auth/google/callback' },
  ]) assert.throws(() => readConfig({ ...env, ...change }))
})

test('Admin and member both receive verified writer access on a dedicated folder without duplicate grants', async () => {
  const admin = { ...user, role: 'admin', driveAccessState: 'pending' }
  const member = { ...admin, id: 2n, role: 'member', email: 'member@example.invalid', status: 'blocked' }
  const permissions = []
  const drive = {
    root: 'storage',
    get: async (id) => ({ id, ownedByMe: true, mimeType: folderType, owners: [{ emailAddress: 'owner@example.invalid' }] }),
    permissions: async () => permissions,
    request: async (path, _, method, body) => {
      assert.equal(path, 'files/storage/permissions')
      assert.equal(method, 'POST')
      assert.equal(body.role, 'writer')
      assert.equal(body.type, 'user')
      const permission = { ...body, id: String(permissions.length + 1) }
      permissions.push(permission)
      return permission
    },
  }
  const access = accessService(drive, {
    initialize: async () => admin,
    update: async (id, patch) => Object.assign(id === admin.id ? admin : member, patch),
  })
  await access.bootstrap(admin.email)
  await access.bootstrap(admin.email)
  await access.change(member, 'active')
  assert.deepEqual(permissions.map((p) => p.emailAddress), [admin.email, member.email])
  assert.equal(admin.drivePermissionId, '1')
  assert.equal(member.drivePermissionId, '2')
  assert.equal(member.status, 'active')
})

test('bootstrap rejects My Drive itself and an unverified parent before creating accounts or permissions', async () => {
  const writes = []
  for (const [root, actual] of [['root', 'storage'], ['storage', 'storage'], ['storage', undefined]]) {
    const drive = {
      root,
      get: async (id) => ({
        id: id === 'root' ? actual : id, mimeType: folderType, ownedByMe: true,
        owners: [{ emailAddress: 'owner@example.invalid' }],
      }),
      permissions: async () => [],
      request: async () => writes.push('permission'),
    }
    const access = accessService(drive, { initialize: async () => writes.push('account') })
    await assert.rejects(access.bootstrap(user.email), { status: 403 })
  }
  assert.deepEqual(writes, [])
})
