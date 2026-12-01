import { z } from 'zod'
import './env-file.js'

const databaseUrl = z.url({ protocol: /^postgres(?:ql)?$/ })
const serverEnv = z.object({
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.string().regex(/^\d+$/).transform(Number).pipe(z.int().min(1).max(65535)).default(3000),
  DATABASE_URL: databaseUrl,
})

export const config = serverEnv.parse(process.env)

export function readAuthConfig() {
  return z.object({
    JWT_SECRET: z.base64url()
      .transform((value) => Buffer.from(value, 'base64url'))
      .refine((key) => key.length >= 32, 'JWT_SECRET requires at least 32 random bytes encoded as base64url'),
    JWT_ISSUER: z.string().min(1).default('rodic-rfi'),
    JWT_AUDIENCE: z.string().min(1).default('rodic-web'),
  }).parse(process.env)
}
