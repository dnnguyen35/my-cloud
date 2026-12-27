import { accessDecision, requireThat, folderType } from './policy.js'

export function accessService(drive, users) {
  const { root, request, permissions } = drive
  const path = 'files/' + root + '/permissions'
  const matching = (item, user) =>
    item.emailAddress?.toLowerCase() === user.email && item.type === 'user' && item.role === 'writer' &&
    !item.deleted && !item.expirationTime && !item.permissionDetails?.some((d) => d.inherited || d.inheritedFrom)
  async function verifyStorage() {
    requireThat(root && root !== 'root', 403, 'Hãy chọn thư mục riêng trong Drive của tôi.')
    const folder = await drive.get(root)
    const top = await drive.get('root')
    requireThat(
      folder.id === root && folder.ownedByMe &&
        folder.mimeType === folderType &&
        !folder.trashed &&
        folder.owners?.length &&
        top?.id && top.id !== root,
    )
    const current = await permissions(root)
    requireThat(!current.some((p) => p.type === 'anyone'), 403, 'Thư mục kho phải ở chế độ riêng tư.')
    return { folder, current }
  }
  async function reconcile(user, grant, storage) {
    const { folder, current } = storage ?? await verifyStorage()
    const decision = accessDecision(user.email, folder.owners, current)
    let permissionId = user.drivePermissionId
    const known = current.find((p) => p.id === permissionId)
    if (decision === 'owner') {
      await users.update(user.id, {
        drivePermissionId: null,
        driveAccessState: 'granted',
        ...(grant && { status: 'active' }),
      })
      return 'Tài khoản này vẫn là chủ thư mục trên Google Drive.'
    }
    requireThat(decision !== 'review' && (!known || matching(known, user)))
    if (!grant) {
      if (known) {
        requireThat(known.permissionDetails?.length &&
          known.permissionDetails.every((detail) => detail.inherited === false && !detail.inheritedFrom),
        409, 'Không xác minh được nguồn quyền trên Drive. Hãy kiểm tra thủ công.')
        await request(path + '/' + known.id, {}, 'DELETE')
      }
      requireThat(!known || !(await permissions(root)).some((p) => p.id === known.id))
      const external = decision === 'writer' && !known
      await users.update(user.id, {
        drivePermissionId: null,
        driveAccessState: external ? 'granted' : 'revoked',
      })
      return external ? 'Tài khoản vẫn có quyền riêng trên Drive.' : ''
    }
    if (decision === 'create') {
      requireThat(user.driveAccessState !== 'review')
      // If Drive accepts the write but the response is lost, require reconciliation before retry.
      await users.update(user.id, { driveAccessState: 'pending', drivePermissionId: null })
      const created = await request(path, { fields: 'id', sendNotificationEmail: false }, 'POST', {
        type: 'user',
        role: 'writer',
        emailAddress: user.email,
      })
      requireThat(created?.id)
      permissionId = created.id
      await users.update(user.id, { drivePermissionId: permissionId })
      requireThat((await permissions(root)).some((p) => p.id === permissionId && matching(p, user)))
    } else if (!known) permissionId = null
    await users.update(user.id, {
      drivePermissionId: permissionId,
      driveAccessState: 'granted',
      status: 'active',
    })
    return ''
  }
  const busy = new Set()
  async function change(user, status) {
    requireThat(user && user.role === 'member' && (user.status !== 'removed' || status === 'removed'))
    requireThat(!busy.has(user.id), 409, 'Đang xử lý tài khoản.')
    busy.add(user.id)
    try {
      if (status !== 'active') await users.revoke(user.id, { status, driveAccessState: 'revoking' })
      return await reconcile(user, status === 'active')
    } catch (error) {
      await users.update(user.id, { driveAccessState: 'review' })
      throw error
    } finally {
      busy.delete(user.id)
    }
  }
  async function bootstrap(email) {
    const storage = await verifyStorage()
    return reconcile(await users.initialize(email), true, storage)
  }
  return { change, bootstrap }
}
