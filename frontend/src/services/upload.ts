import { del, get } from 'idb-keyval'
import { z } from 'zod'
import { api, ApiError, retryAfter } from '../api/client'
import { conflict, record, session, saveProgress, type Job, type Saved } from './uploadStore'

const init = z.union([session, z.object({ conflicts: z.array(conflict) })])
const status = z.union([
  z.object({ offset: z.number().int().nonnegative() }),
  z.object({ driveFileId: z.string() }),
  z.object({ session }),
  z.object({ expired: z.literal(true) }),
])
const completed = z.object({ id: z.string(), keptBoth: z.boolean().optional(), uncertain: z.boolean().optional() })
const chunk = 8 * 1024 * 1024

function proof(saved: Saved) {
  const { sessionUri, receipt } = saved.session!
  return { sessionUri, receipt }
}

async function finish(key: string, saved: Saved, cancelling = false) {
  const result = await api('/uploads/complete', completed, {
    ...proof(saved), driveFileId: saved.session!.target, cancelling,
  })
  if (result.id !== saved.session!.target) throw new ApiError(409, 'Sai mã tệp đã xác nhận.')
  await del(key)
  if (result.uncertain) return 'Đã tải bản mới. Hãy kiểm tra bản cũ trên Drive.'
  if (result.keptBoth) return 'Đã giữ cả hai bản.'
  return cancelling ? 'Drive đã nhận tệp. Đã giữ lại.' : 'Đã tải lên'
}

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal.addEventListener('abort', done, { once: true })
  })
}

function validateSession(saved: Saved) {
  const url = new URL(saved.session!.sessionUri!)
  if (url.origin !== 'https://www.googleapis.com' || url.username || url.password ||
    url.pathname !== '/upload/drive/v3/files' || !url.searchParams.get('upload_id'))
    throw new ApiError(400, 'Địa chỉ phiên tải không hợp lệ.')
}

type Report = (info: string, percent?: number) => void
export async function transfer(job: Job, signal: AbortSignal, report: Report): Promise<Partial<Job>> {
  const saved = record.parse(await get(job.key))
  signal.throwIfAborted()
  if (saved.state === 'cancelling') return { state: 'cancel' }
  let probe = !!saved.session
  let attempt = 0
  let renewed = false
  let expiredPut = false
  while (true) {
    signal.throwIfAborted()
    try {
      if (!saved.session) {
        const result = await api('/uploads/init', init, {
          name: job.name, parentId: job.parentId, sizeBytes: job.size, mimeType: job.mimeType, choice: job.choice,
        }, 'POST', signal)
        if ('conflicts' in result) return { state: 'conflict', conflicts: result.conflicts }
        saved.session = result
        saved.state = job.size ? 'sending' : 'pending_complete'
        signal.throwIfAborted()
        await saveProgress(job.key, saved)
      }
      signal.throwIfAborted()
      if (saved.state === 'pending_complete') {
        report('Đang xác nhận…', 100)
        const info = await finish(job.key, saved)
        return { state: 'done', file: undefined, info }
      }
      if (probe) {
        report('Đang kiểm tra với Drive…')
        const result = await api('/uploads/status', status, {
          ...proof(saved), renew: !renewed,
        }, 'POST', signal)
        if ('driveFileId' in result) {
          if (result.driveFileId !== saved.session.target) throw new ApiError(409, 'Sai mã tệp.')
          saved.state = 'pending_complete'
          await saveProgress(job.key, saved)
          continue
        }
        if ('expired' in result) throw new ApiError(410, 'Phiên tải đã hết hạn. Hãy thử lại.')
        if ('session' in result) {
          if (result.session.target !== saved.session.target) throw new ApiError(409, 'Sai mã tệp.')
          saved.session = result.session
          saved.offset = 0
          renewed = true
          await saveProgress(job.key, saved)
        } else {
          if (expiredPut && result.offset === saved.offset)
            throw new ApiError(503, 'Drive chưa xác nhận phiên mới.')
          saved.offset = result.offset
        }
        expiredPut = false
        probe = false
      }
      if (!job.file) return { state: 'select' }
      const { offset, size } = saved
      if (offset >= size) throw new ApiError(503, 'Đang chờ Drive xác nhận.')
      validateSession(saved)
      signal.throwIfAborted()
      const end = Math.min(offset + chunk, size)
      const percent = Math.floor(offset / size * 100)
      report('Đang tải ' + percent + '%', percent)
      const response = await fetch(saved.session.sessionUri!, {
        method: 'PUT', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        signal: AbortSignal.any([signal, AbortSignal.timeout(30000 * (attempt + 1))]),
        headers: {
          'Content-Type': saved.mimeType,
          'Content-Range': 'bytes ' + offset + '-' + (end - 1) + '/' + size,
        },
        body: job.file.slice(offset, end),
      })
      probe = true
      if (response.status === 200 || response.status === 201) {
        const result = await response.json().catch(() => null)
        if (result?.id !== saved.session.target) throw new ApiError(502, 'Đang kiểm tra mã tệp.')
        saved.state = 'pending_complete'
        await saveProgress(job.key, saved)
        continue
      }
      if ([404, 410].includes(response.status)) {
        expiredPut = true
        continue
      }
      if (response.status !== 308)
        throw new ApiError(response.status, 'Drive chưa nhận được dữ liệu.', retryAfter(response.headers))
      const range = response.headers.get('range')?.match(/^bytes=0-(\d+)$/)
      if (range) {
        saved.offset = Number(range[1]) + 1
        probe = false
      } else {
        const result = await api('/uploads/status', status, proof(saved), 'POST', signal)
        if ('driveFileId' in result) {
          if (result.driveFileId !== saved.session.target) throw new ApiError(409, 'Sai mã tệp.')
          saved.state = 'pending_complete'
          await saveProgress(job.key, saved)
          continue
        }
        if (!('offset' in result)) throw new ApiError(503, 'Cần kiểm tra lại phiên tải.')
        saved.offset = result.offset
        probe = false
      }
      if (saved.offset <= offset || saved.offset > end) throw new ApiError(503, 'Drive chưa xác nhận tiến độ.')
      saved.state = 'sending'
      await saveProgress(job.key, saved)
      attempt = 0
    } catch (error) {
      if (signal.aborted) throw error
      const transient = error instanceof ApiError
        ? [408, 429, 500, 502, 503, 504].includes(error.status)
        : error instanceof TypeError || (error instanceof DOMException && error.name === 'TimeoutError')
      if (!navigator.onLine) throw error
      if (attempt >= 3 && error instanceof TypeError)
        throw new ApiError(503, 'Không gửi được tệp. Bạn có thể tải thủ công trên Drive rồi đồng bộ.')
      if (!transient || attempt >= 3) throw error
      probe = !!saved.session
      const delay = Math.max([2000, 5000, 10000][attempt++], error instanceof ApiError ? error.retryAfter : 0)
      report('Thử lại sau ' + Math.ceil(delay / 1000) + ' giây')
      await wait(delay, signal)
    }
  }
}

export async function cancelUpload(key: string) {
  const saved = record.parse(await get(key))
  if (saved.session) {
    saved.state = 'cancelling'
    await saveProgress(key, saved)
    const result = await api('/uploads/status', status, proof(saved))
    if ('driveFileId' in result) {
      if (result.driveFileId !== saved.session.target) throw new ApiError(409, 'Sai mã tệp.')
      return finish(key, saved, true)
    }
    if ('offset' in result && saved.size && result.offset >= saved.size)
      throw new ApiError(503, 'Drive đang xác nhận tệp. Hãy kiểm tra lại.')
  }
  await del(key)
  return 'Đã hủy'
}
