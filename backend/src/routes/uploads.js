import { createHash, randomUUID } from 'node:crypto'
import { SignJWT, jwtVerify } from 'jose'
import { z } from 'zod'
import { id, name, availableName } from './files.js'
import { requireThat, HttpError } from '../services/policy.js'
import { checkDestination } from '../services/fileChanges.js'
import { conflicts, findUpload, finishUpload } from '../services/uploads.js'

const hash = (s) => createHash('sha256').update(s ?? '').digest('base64url')
const init = z.strictObject({
  parentId: id,
  name,
  mimeType: z.string().regex(/^[\w.+-]+\/[\w.+-]+$/).max(255).toLowerCase(),
  sizeBytes: z.number().int().nonnegative(),
  choice: z.union([
    z.literal('keep'),
    z.strictObject({ id, version: z.string().regex(/^\d+$/) }),
  ]).optional(),
})
const proof = z.strictObject({ sessionUri: z.url().nullable(), receipt: z.string() })

function validUri(value) {
  const uri = new URL(value)
  requireThat(
    uri.origin === 'https://www.googleapis.com' &&
      uri.pathname === '/upload/drive/v3/files' &&
      !uri.username && !uri.password && uri.searchParams.get('upload_id'),
  )
}

export function uploadRoutes(api, ctx) {
  const { config, drive } = ctx
  const secret = Buffer.from(config.UPLOAD_RECEIPT_SECRET)
  const metadata = (claim) => ({
    id: claim.target, name: claim.name, parents: [claim.parentId],
    mimeType: claim.mimeType, appProperties: { uploadId: claim.uploadId },
  })
  async function issue(claim) {
    let sessionUri = null
    if (claim.size) {
      sessionUri = await drive.request(
        'files', { uploadType: 'resumable', fields: 'id' }, 'POST', metadata(claim),
        {
          'X-Upload-Content-Type': claim.mimeType,
          'X-Upload-Content-Length': String(claim.size),
          Origin: config.FRONTEND_ORIGIN,
        },
      )
      validUri(sessionUri)
    }
    const receipt = await new SignJWT({ ...claim, hash: hash(sessionUri) })
      .setProtectedHeader({ alg: 'HS256' })
      .setAudience('upload')
      .setExpirationTime('7d')
      .sign(secret)
    return { sessionUri, receipt, target: claim.target, expires: Date.now() + 7 * 86400000 }
  }
  async function authorize(req, { sessionUri, receipt }) {
    const claim = await jwtVerify(receipt, secret, { algorithms: ['HS256'], audience: 'upload' })
      .then((v) => v.payload)
      .catch(() => null)
    requireThat(
      claim?.target && claim.sub === String(req.user.id) &&
        claim.version === String(req.user.authVersion) && claim.hash === hash(sessionUri),
      403, 'Phiên tải không còn hợp lệ. Hãy kiểm tra Drive và đồng bộ lại.',
    )
    if (claim.size) validUri(sessionUri)
    await checkDestination(drive, claim.parentId)
    return claim
  }

  api.post('/uploads/init', async (req, res) => {
    const input = init.parse(req.body)
    requireThat(!input.mimeType.startsWith('application/vnd.google-apps.'))
    await checkDestination(drive, input.parentId)
    let filename = input.name
    const replace = typeof input.choice === 'object' ? input.choice : undefined
    if (input.choice === 'keep') filename = await availableName(drive, input.parentId, input.name)
    else {
      const matches = await conflicts(drive, input.parentId, input.name)
      if (replace) requireThat(matches.some((file) => file.id === replace.id &&
        file.version === replace.version && file.replaceable), 409, 'Tệp đã thay đổi. Hãy chọn lại.')
      else if (matches.length) return res.json({ conflicts: matches })
    }
    const { ids } = await drive.request('files/generateIds', { count: 1 })
    res.json(await issue({
      sub: String(req.user.id), version: String(req.user.authVersion),
      target: id.parse(ids[0]), uploadId: randomUUID(), name: filename,
      mimeType: input.mimeType, parentId: input.parentId, size: input.sizeBytes, replace,
    }))
  })

  api.post('/uploads/status', async (req, res) => {
    const input = proof.extend({ renew: z.boolean().optional() }).parse(req.body)
    const claim = await authorize(req, input)
    if (!claim.size) {
      const item = await findUpload(drive, claim)
      return res.json(item ? { driveFileId: item.id } : { offset: 0 })
    }
    const r = await fetch(input.sessionUri, {
      method: 'PUT',
      headers: { 'Content-Range': 'bytes */' + claim.size, 'Content-Length': '0' },
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
    })
    if (r.status === 308) {
      const range = r.headers.get('range')
      const match = range?.match(/^bytes=0-(\d+)$/)
      const offset = match ? Number(match[1]) + 1 : 0
      requireThat((!range || match) && offset <= claim.size, 502, 'Drive trả về vị trí không hợp lệ.')
      return res.json({ offset })
    }
    if (r.ok || [404, 410].includes(r.status)) {
      const item = await findUpload(drive, claim)
      if (item) return res.json({ driveFileId: item.id })
      requireThat(!r.ok, 503, 'Drive đang xác nhận tệp.')
      if (!input.renew) return res.json({ expired: true })
      return res.json({ session: await issue(claim) })
    }
    const retry = r.headers.get('retry-after')
    if (retry) res.set('Retry-After', retry)
    throw new HttpError(r.status === 429 ? 429 : 502, 'Không kiểm tra được phiên tải.')
  })

  api.post('/uploads/complete', async (req, res) => {
    const input = proof.extend({ driveFileId: id, cancelling: z.boolean().optional() }).parse(req.body)
    const claim = await authorize(req, input)
    requireThat(input.driveFileId === claim.target)
    if (!claim.size && !input.cancelling && !(await findUpload(drive, claim))) {
      await drive.request('files', { fields: 'id' }, 'POST', metadata(claim))
    }
    res.json(await finishUpload(ctx, claim, req.user, input.cancelling))
  })
}
