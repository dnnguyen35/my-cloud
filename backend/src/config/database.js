import { readFileSync } from 'node:fs'

export function connection(value) {
  const url = new URL(value)
  const database = url.pathname.slice(1)
  if (url.protocol !== 'mysql:' || !database || !url.username) throw Error('Invalid DATABASE_URL')
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  const ca = process.env.DB_CA_FILE
  return {
    host: url.hostname,
    port: Number(url.port || 3306),
    database,
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    ...((!local || process.env.NODE_ENV === 'production' || ca) && {
      ssl: { rejectUnauthorized: true, verifyIdentity: true, ...(ca && { ca: readFileSync(ca, 'utf8') }) },
    }),
  }
}
