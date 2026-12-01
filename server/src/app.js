import express from 'express'
import { z } from 'zod'
import { HttpError, errorHandler, notFound } from './middleware/errors.js'
import { validate } from './middleware/validate.js'
import { packagesRouter } from './modules/admin/packages.js'
import { usersRouter } from './modules/admin/users.js'
import { requireAuthentication } from './modules/auth/authorization.js'
import { authRouter } from './modules/auth/routes.js'
import { rfisRouter } from './modules/rfis/routes.js'
import { dashboardRouter, progressRouter } from './modules/progress/routes.js'

export function createApp(prisma, authSettings) {
  const app = express()
  app.disable('x-powered-by')
  app.use(express.json({ limit: '64kb' }))

  app.get('/api/v1/health', validate({ query: z.strictObject({}) }), async (_req, res) => {
    res.set('Cache-Control', 'no-store')
    try {
      await prisma.$queryRaw`SELECT 1`
    } catch {
      throw new HttpError(503, 'DATABASE_UNAVAILABLE', 'Database is unavailable')
    }
    res.json({ status: 'ok', database: 'up' })
  })

  const authenticate = requireAuthentication(prisma, authSettings)
  app.use('/api/v1/auth', authRouter(prisma, authSettings, authenticate))
  app.use('/api/v1/users', usersRouter(prisma, authenticate))
  const packages = packagesRouter(prisma, authenticate)
  packages.use('/:id', progressRouter(prisma))
  app.use('/api/v1/packages', packages)
  app.use('/api/v1/rfis', rfisRouter(prisma, authenticate))
  app.use('/api/v1/dashboard', dashboardRouter(prisma, authenticate))

  app.use(notFound)
  app.use(errorHandler)
  return app
}
