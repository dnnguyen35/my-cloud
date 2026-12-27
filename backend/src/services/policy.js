export class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}
export function requireThat(
  condition,
  status = 403,
  message = 'Bạn không có quyền thực hiện thao tác này.',
) {
  if (!condition) throw new HttpError(status, message)
}
export function verifyLogin(user, claims) {
  const email = claims.email?.trim().toLowerCase()
  requireThat(
    user?.status === 'active' &&
      user.driveAccessState === 'granted' &&
      claims.email_verified === true &&
      email === user.email &&
      claims.sub &&
      (user.googleSub ? user.googleSub === claims.sub : email.endsWith('@gmail.com') || !!claims.hd),
  )
}
export function verifySession(user, claims) {
  requireThat(
    user?.status === 'active' &&
      user.driveAccessState === 'granted' &&
      String(user.id) === claims.sub &&
      String(user.authVersion) === claims.auth_version,
    401,
    'Phiên đã hết hạn.',
  )
}
export function accessDecision(email, owners, permissions) {
  const matches = (p) => p.emailAddress?.toLowerCase() === email
  if (owners?.some(matches)) return 'owner'
  const found = permissions.filter((p) => p.type === 'user' && matches(p))
  if (found.some((p) => p.role === 'writer' && !p.deleted && !p.expirationTime)) return 'writer'
  return found.length ? 'review' : 'create'
}
export const folderType = 'application/vnd.google-apps.folder'
export async function inside(get, id, root, { trash = false, exclude } = {}) {
  const seen = new Set()
  let first
  while (id !== root) {
    requireThat(id && !seen.has(id) && id !== exclude && seen.size < 128)
    seen.add(id)
    const item = await get(id)
    requireThat(
      item.id === id && !item.shortcutDetails && (trash || !item.trashed) && item.parents?.length === 1,
    )
    first ??= item
    id = item.parents[0]
  }
  requireThat(root !== exclude)
  return first ?? { id: root, mimeType: folderType }
}

export function albumEligible(item, parent) {
  return !!(
    parent?.inScope &&
    parent.isFolder &&
    !parent.isTrashed &&
    parent.shareToken &&
    parent.autoShareNew &&
    item.parentDriveId === parent.driveFileId &&
    item.inScope &&
    !item.isTrashed &&
    /^(image|video)\//.test(item.mimeType)
  )
}
export function wantsPublic(item, parent) {
  return !!(item.inScope && !item.isTrashed && (item.shareToken || albumEligible(item, parent)))
}
