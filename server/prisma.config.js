import { defineConfig } from 'prisma/config'
import './src/env-file.js'

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'node prisma/seed.js',
  },
  datasource: {
    url: process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL,
  },
})
