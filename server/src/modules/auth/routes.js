import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import { z } from 'zod'
import { HttpError } from '../../middleware/errors.js'
import { validate } from '../../middleware/validate.js'
import { accessiblePackageIds, issueToken, tokenAccountSelect } from './authorization.js'
import { emailInput } from './inputs.js'
import { verifyPassword } from './passwords.js'

const loginBody = z.strictObject({
  email: emailInput,
  password: z.string().min(1),
})

export function authRouter(prisma, settings, authenticate) {
  const router = Router()
  const limitLogin = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    handler: (_req, _res, next) => next(
      new HttpError(429, 'LOGIN_RATE_LIMITED', 'Too many login attempts. Try again later.'),
    ),
  })

  router.post('/login', limitLogin, validate({ body: loginBody }), async (_req, res) => {
    res.set('Cache-Control', 'no-store')
    const { email, password } = res.locals.input.body
    const user = await prisma.user.findUnique({
      where: { email },
      select: { ...tokenAccountSelect, passwordHash: true },
    })
    const verified = await verifyPassword(password, user?.passwordHash)
    if (!verified || !user?.active) {
      throw new HttpError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect')
    }

    const { passwordHash: _passwordHash, authVersion, ...profile } = user
    res.json({ ...issueToken({ id: profile.id, authVersion }, settings), user: profile })
  })

  router.get('/me', authenticate, async (_req, res) => {
    const { authVersion: _authVersion, ...profile } = res.locals.actor
    res.json({ ...profile, packageIds: await accessiblePackageIds(prisma, profile) })
  })

  return router
}
