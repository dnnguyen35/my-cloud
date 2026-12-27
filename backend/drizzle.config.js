import { defineConfig } from 'drizzle-kit'
import { connection } from './src/config/database.js'

export default defineConfig({
  dialect: 'mysql',
  schema: './src/db/schema.js',
  out: './migrations',
  ...(process.env.DATABASE_URL && { dbCredentials: connection(process.env.DATABASE_URL) }),
})
