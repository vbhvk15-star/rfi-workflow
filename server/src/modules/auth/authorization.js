import jwt from 'jsonwebtoken'
import { z } from 'zod'
import { HttpError } from '../../middleware/errors.js'

export const accountSelect = {
  id: true,
  email: true,
  name: true,
  role: true,
  active: true,
  createdAt: true,
  updatedAt: true,
}

export const tokenAccountSelect = { ...accountSelect, authVersion: true }

const tokenLifetime = 15 * 60
const claims = z.object({ sub: z.uuid(), ver: z.int().nonnegative(), exp: z.int() })

export function issueToken(user, settings) {
  const issuedAt = Math.floor(Date.now() / 1000)
  const token = jwt.sign({ ver: user.authVersion, iat: issuedAt }, settings.JWT_SECRET, {
    algorithm: 'HS256',
    issuer: settings.JWT_ISSUER,
    audience: settings.JWT_AUDIENCE,
    subject: user.id,
    expiresIn: tokenLifetime,
  })
  return { token, expiresAt: new Date((issuedAt + tokenLifetime) * 1000) }
}

export function requireAuthentication(prisma, settings) {
  return async (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    const bearer = /^Bearer ([^\s]+)$/i.exec(req.get('authorization') ?? '')
    let token
    try {
      if (bearer) {
        const decoded = jwt.verify(bearer[1], settings.JWT_SECRET, {
          algorithms: ['HS256'],
          issuer: settings.JWT_ISSUER,
          audience: settings.JWT_AUDIENCE,
          maxAge: tokenLifetime,
        })
        token = claims.parse(decoded)
      }
    } catch {
      // Expired, malformed and incorrectly signed tokens share the same response.
    }

    if (!token) throw unauthenticated()
    const user = await prisma.user.findUnique({ where: { id: token.sub }, select: tokenAccountSelect })
    if (!user?.active || user.authVersion !== token.ver) throw unauthenticated()
    res.locals.actor = user
    next()
  }
}

export function unauthenticated() {
  return new HttpError(401, 'AUTHENTICATION_REQUIRED', 'A valid access token is required')
}

export function requireRole(...roles) {
  return (_req, res, next) => {
    const { actor } = res.locals
    if (!actor) throw unauthenticated()
    if (!roles.includes(actor.role)) throw new HttpError(403, 'FORBIDDEN', 'This role cannot perform that action')
    next()
  }
}

export function packageScope(actor) {
  return actor.role === 'ADMIN' ? {} : { memberships: { some: { userId: actor.id } } }
}

export async function accessiblePackageIds(db, actor) {
  const packages = await db.package.findMany({
    where: packageScope(actor),
    select: { id: true },
    orderBy: { code: 'asc' },
  })
  return packages.map(({ id }) => id)
}
