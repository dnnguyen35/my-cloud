import mysql from 'mysql2/promise'
import { drizzle } from 'drizzle-orm/mysql2'
import { connection } from '../config/database.js'
export function connect(config) {
  const pool = mysql.createPool({
    ...connection(config.DATABASE_URL),
    waitForConnections: true,
    connectionLimit: config.DB_POOL_LIMIT,
    queueLimit: config.DB_QUEUE_LIMIT,
    timezone: 'Z',
    supportBigNumbers: true,
    bigNumberStrings: true,
    connectTimeout: 5000,
  })
  const db = drizzle(pool)
  return {
    db,
    close: () => pool.end(),
    check: async () => {
      let timer
      try {
        await Promise.race([
          pool.query({ sql: 'SELECT 1', timeout: 1500 }),
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(Error('timeout')), 2000)
          }),
        ])
      } finally {
        clearTimeout(timer)
      }
    },
  }
}
