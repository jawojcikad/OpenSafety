import { defineConfig } from 'drizzle-kit'

export default defineConfig({
  schema: './src/db/schema.sqlite.ts',
  out: './drizzle',
  dialect: 'sqlite',
  dbCredentials: {
    url: process.env.DATABASE_PATH ?? './data/safeguard.db',
  },
  strict: true,
  verbose: true,
})
