import { z } from 'zod'
const positive = (n, max) => z.coerce.number().int().min(1).max(max).default(n)
const required = z.string().trim().min(1)
const secret = required.min(32)
export function readConfig(env) {
  const vps = env.DEPLOY_PROFILE === 'vps'
  return z
    .object({
      NODE_ENV: z.enum(['production', 'development', 'test']).default('development'),
      PORT: positive(3000, 65535),
      DEPLOY_PROFILE: z.enum(['render-free', 'vps']).default('render-free'),
      TRUST_PROXY: z.coerce.number().int().min(0).max(3).default(0),
      FRONTEND_ORIGIN: z.url(),
      GOOGLE_REDIRECT_URI: z.url(),
      ADMIN_EMAIL: z.string().trim().toLowerCase().pipe(z.email()),
      DATABASE_URL: required,
      GOOGLE_ROOT_FOLDER_ID: z
        .string()
        .trim()
        .regex(/^[\w-]{1,128}$/)
        .refine((s) => s !== 'root'),
      GOOGLE_CLIENT_ID: required,
      GOOGLE_CLIENT_SECRET: required,
      GOOGLE_REFRESH_TOKEN: required,
      SESSION_SECRET: secret,
      UPLOAD_RECEIPT_SECRET: secret,
      PUBLIC_LINKS_ENABLED: z
        .enum(['true', 'false'])
        .default('false')
        .transform((s) => s === 'true'),
      DB_POOL_LIMIT: positive(vps ? 5 : 3, 25),
      DB_QUEUE_LIMIT: positive(vps ? 25 : 12, 100),
      DRIVE_JOB_CONCURRENCY: positive(2, 2),
      THUMB_CONCURRENCY: positive(4, 4),
      CACHE_MAX_BYTES: positive(vps ? 8388608 : 4194304, 67108864),
      SYNC_PAGE_SIZE: positive(100, 100),
      THUMB_BUDGET_BYTES: z.coerce.number().int().nonnegative().default(1e9),
    })
    .refine((c) => c.SESSION_SECRET !== c.UPLOAD_RECEIPT_SECRET, { path: ['UPLOAD_RECEIPT_SECRET'] })
    .refine(
      (c) => {
        const url = new URL(c.FRONTEND_ORIGIN)
        return (
          url.origin === c.FRONTEND_ORIGIN &&
          (url.protocol === 'https:' ||
            (url.protocol === 'http:' && c.NODE_ENV !== 'production' && ['localhost', '127.0.0.1'].includes(url.hostname))) &&
          c.GOOGLE_REDIRECT_URI === url.origin + '/api/auth/google/callback'
        )
      },
      { path: ['FRONTEND_ORIGIN', 'GOOGLE_REDIRECT_URI'] },
    )
    .parse(env)
}
