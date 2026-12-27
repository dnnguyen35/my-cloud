import { validCover } from '../services/storage.js'
import { OAuth2Client } from 'google-auth-library'
import { HttpError, requireThat, inside, folderType } from '../services/policy.js'

export function thumbnailUrl(link) {
  const url = new URL(link)
  requireThat(
    url.protocol === 'https:' &&
      /^lh\d+\.googleusercontent\.com$/.test(url.host) &&
      !url.username && !url.password && !url.searchParams.has('access_token'),
  )
  return url.href
}

export const fields =
  'id,name,parents,mimeType,size,version,createdTime,md5Checksum,trashed,shortcutDetails,webViewLink,webContentLink,ownedByMe,owners(emailAddress),capabilities(canShare),copyRequiresWriterPermission,appProperties'
export function google(config) {
  const {
    GOOGLE_CLIENT_ID: clientId,
    GOOGLE_CLIENT_SECRET: clientSecret,
    GOOGLE_REDIRECT_URI: redirectUri,
    GOOGLE_ROOT_FOLDER_ID: root,
  } = config
  const login = new OAuth2Client({ clientId, clientSecret, redirectUri })
  const storage = new OAuth2Client({ clientId, clientSecret })
  storage.setCredentials({ refresh_token: config.GOOGLE_REFRESH_TOKEN })
  async function request(path, query = {}, method = 'GET', body, uploadHeaders) {
    const url = new URL(
      'https://www.googleapis.com/' + (uploadHeaders ? 'upload/' : '') + 'drive/v3/' + path,
    )
    for (const [k, v] of Object.entries(query)) if (v != null) url.searchParams.set(k, v)
    const { token } = await storage.getAccessToken()
    const response = await fetch(url, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
        ...uploadHeaders,
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    if (!response.ok)
      throw new HttpError(response.status === 404 ? 404 : 502, 'Google Drive chưa xử lý được yêu cầu.')
    if (uploadHeaders) return response.headers.get('location')
    return response.status === 204 ? null : response.json()
  }
  const get = (id) => request('files/' + id, { fields })
  const check = (id, options) => inside(get, id, root, options)
  async function thumbnail(id, album) {
    const item = await inside(
      (key) => request('files/' + key, {
        fields: 'id,parents,trashed,shortcutDetails' +
          (key === id ? ',mimeType,thumbnailLink,thumbnailVersion,modifiedTime' : ''),
      }),
      id,
      root,
    )
    if (album && !validCover(item, album)) return null
    if (!item.thumbnailLink || !/^(image|video)\//.test(item.mimeType)) return null
    return {
      url: thumbnailUrl(item.thumbnailLink),
      version: item.modifiedTime ? item.modifiedTime + '/' + (item.thumbnailVersion ?? '') : null,
    }
  }
  async function fetchThumbnail(link, signal) {
    const url = thumbnailUrl(link)
    const { token } = await storage.getAccessToken()
    return fetch(url, { headers: { Authorization: 'Bearer ' + token }, redirect: 'error', signal })
  }
  async function folder(id, exclude) {
    const item = id === root ? await get(root) : await check(id, { exclude })
    if (id === root) requireThat(root !== exclude && item.id === root && item.ownedByMe && !item.trashed)
    requireThat(item.mimeType === folderType)
    return item
  }
  async function permissions(id) {
    const all = []
    let pageToken
    do {
      const page = await request('files/' + id + '/permissions', {
        fields:
          'nextPageToken,permissions(id,emailAddress,role,type,deleted,expirationTime,allowFileDiscovery,permissionDetails(inherited,inheritedFrom))',
        pageSize: 100,
        pageToken,
      })
      all.push(...page.permissions)
      pageToken = page.nextPageToken
    } while (pageToken)
    return all
  }
  return { root, get, check, folder, permissions, request, login, thumbnail, fetchThumbnail }
}
