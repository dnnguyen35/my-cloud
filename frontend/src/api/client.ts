import { z } from 'zod'
import { base } from './base'

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public retryAfter = 0,
  ) {
    super(message)
  }
}
export function retryAfter(headers: Headers) {
  const value = headers.get('Retry-After')
  if (!value) return 0
  return Math.max(0, /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now()) || 0
}
let csrf = ''
export const profile = z.object({
  id: z.string(),
  email: z.string(),
  role: z.enum(['admin', 'member']),
  root: z.string(),
  csrf: z.string(),
  sharing: z.boolean(),
})
export type Profile = z.infer<typeof profile>
export async function api<T>(
  path: string,
  schema: z.ZodType<T>,
  body?: unknown,
  method = body === undefined ? 'GET' : 'POST',
  signal?: AbortSignal,
  timeout = 90000,
) {
  const response = await fetch(base + '/api' + path, {
    method,
    credentials: 'include',
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout),
    headers: body === undefined ? {} : { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
    body: JSON.stringify(body),
  })
  const data = response.status === 204 ? null : await response.json().catch(() => null)
  if (!response.ok) {
    if (response.status === 401) window.dispatchEvent(new Event('expired'))
    const detail = typeof data?.message === 'string' && data.message ? data.message : 'Không thể kết nối máy chủ.'
    throw new ApiError(response.status, detail, retryAfter(response.headers))
  }
  return schema.parse(data)
}
export async function me(signal: AbortSignal) {
  const user = await api('/me', profile, undefined, 'GET', signal, 20000)
  signal.throwIfAborted()
  csrf = user.csrf
  return user
}
export function message(e: unknown) {
  return e instanceof ApiError ? e.message : 'Không thể hoàn tất. Hãy kiểm tra kết nối rồi thử lại.'
}

export function readError(error: unknown) {
  if (error instanceof ApiError) {
    if (error.status === 429) return 'Có quá nhiều yêu cầu. Hãy đợi một lát rồi thử lại.'
    if (error.status < 500) return error.message
    return 'Máy chủ đang tạm thời gián đoạn. Hãy thử lại sau ít phút.'
  }
  if (error instanceof Error && error.name === 'TimeoutError') {
    return 'Máy chủ phản hồi chậm. Hãy thử lại sau ít phút.'
  }
  return 'Hãy kiểm tra kết nối Internet hoặc thử lại sau ít phút.'
}
