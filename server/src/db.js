import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client.ts'
import { config } from './config.js'

export const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: config.DATABASE_URL,
    connectionTimeoutMillis: 3000,
    statement_timeout: 5000,
  }),
})
