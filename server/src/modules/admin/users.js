import { Router } from 'express'
import { z } from 'zod'
import { UserRole } from '../../../generated/prisma/enums.ts'
import { recordAudit } from '../../audit.js'
import { lockPackages } from '../../locks.js'
import { HttpError } from '../../middleware/errors.js'
import { paginationQuery, uuidInput, validate } from '../../middleware/validate.js'
import { requireRole, tokenAccountSelect } from '../auth/authorization.js'
import { emailInput, newPasswordInput } from '../auth/inputs.js'
import { hashPassword } from '../auth/passwords.js'
import { adminWrite } from './transaction.js'

const userIdParams = z.strictObject({ id: uuidInput })
const userBody = z.strictObject({
  email: emailInput,
  name: z.string().trim().min(1).max(120),
  password: newPasswordInput,
  role: z.enum(UserRole),
})
const updateBody = userBody.partial().extend({ active: z.boolean().optional() })
  .refine((body) => Object.keys(body).length > 0, 'Provide at least one field to update')
const assignmentsBody = z.strictObject({
  packageIds: z.array(uuidInput).max(1000)
    .refine((ids) => new Set(ids).size === ids.length, 'Package IDs must be unique'),
})
const memberSelect = { packageId: true }
const userWithMemberships = {
  ...tokenAccountSelect,
  memberships: { select: memberSelect, orderBy: { packageId: 'asc' } },
}

function userProfile({ authVersion: _version, memberships, ...profile }) {
  return { ...profile, packageIds: memberships.map(({ packageId }) => packageId) }
}

async function findUser(tx, id) {
  const user = await tx.user.findUnique({ where: { id }, select: userWithMemberships })
  if (!user) throw new HttpError(404, 'NOT_FOUND', 'User not found')
  return user
}

async function replaceMemberships(tx, actor, user, packageIds) {
  const previousIds = new Set(user.memberships.map(({ packageId }) => packageId))
  const nextIds = new Set(packageIds)
  const leaving = [...previousIds].filter((id) => !nextIds.has(id))
  const joining = [...nextIds].filter((id) => !previousIds.has(id))
  if (leaving.length === 0 && joining.length === 0) return

  const locked = await lockPackages(tx, [...leaving, ...joining])
  if (locked.length !== leaving.length + joining.length) {
    throw new HttpError(404, 'NOT_FOUND', 'One or more packages were not found')
  }

  if (leaving.length) {
    await tx.packageMember.deleteMany({ where: { userId: user.id, packageId: { in: leaving } } })
  }
  if (joining.length) {
    await tx.packageMember.createMany({ data: joining.map((packageId) => ({ packageId, userId: user.id })) })
  }
  for (const packageId of [...leaving, ...joining]) {
    const membership = { userId: user.id, packageId }
    const removed = previousIds.has(packageId)
    await recordAudit(tx, {
      actorId: actor.id,
      action: removed ? 'PACKAGE_UNASSIGNED' : 'PACKAGE_ASSIGNED',
      entityType: 'PackageMember',
      entityId: `${packageId}:${user.id}`,
      packageId,
      before: removed ? membership : undefined,
      after: removed ? undefined : membership,
    })
  }
}

export function usersRouter(prisma, authenticate) {
  const router = Router()
  router.use(authenticate, requireRole('ADMIN'))

  router.get('/', validate({ query: paginationQuery }), async (_req, res) => {
    const { page, pageSize } = res.locals.input.query
    const [total, users] = await prisma.$transaction([
      prisma.user.count(),
      prisma.user.findMany({
        select: userWithMemberships,
        orderBy: { email: 'asc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ], { isolationLevel: 'RepeatableRead' })
    res.json({ items: users.map(userProfile), pagination: { page, pageSize, total } })
  })

  router.post('/', validate({ body: userBody }), async (_req, res) => {
    const { actor, input } = res.locals
    const { password, ...data } = input.body
    const passwordHash = await hashPassword(password)
    const user = await adminWrite(prisma, actor, async (tx) => {
      const created = await tx.user.create({ data: { ...data, passwordHash }, select: userWithMemberships })
      await recordAudit(tx, {
        actorId: actor.id, action: 'USER_CREATED', entityType: 'User', entityId: created.id, after: created,
      })
      return created
    }, { lockAdminCount: data.role === 'ADMIN' })
    res.status(201).json(userProfile(user))
  })

  router.patch('/:id', validate({ params: userIdParams, body: updateBody }), async (_req, res) => {
    const { actor, input } = res.locals
    const { id } = input.params
    const { password, ...data } = input.body
    const passwordHash = password === undefined ? undefined : await hashPassword(password)
    const user = await adminWrite(prisma, actor, async (tx) => {
      const previous = await findUser(tx, id)
      const changes = Object.fromEntries(Object.entries(data).filter(([field, value]) => previous[field] !== value))
      if (Object.keys(changes).length === 0 && passwordHash === undefined) return previous

      const roleChanged = changes.role !== undefined
      const activeChanged = changes.active !== undefined
      if (previous.role === 'ADMIN' && previous.active && (changes.active === false || roleChanged)) {
        const otherAdmins = await tx.user.count({ where: { role: 'ADMIN', active: true, id: { not: id } } })
        if (!otherAdmins) throw new HttpError(409, 'LAST_ADMIN', 'At least one active administrator is required')
      }
      if (roleChanged) await replaceMemberships(tx, actor, previous, [])

      const revokeTokens = passwordHash !== undefined || roleChanged || activeChanged
      const updated = await tx.user.update({
        where: { id },
        data: { ...changes, passwordHash, authVersion: revokeTokens ? { increment: 1 } : undefined },
        select: userWithMemberships,
      })
      await recordAudit(tx, {
        actorId: actor.id,
        action: passwordHash === undefined ? 'USER_UPDATED' : 'USER_PASSWORD_CHANGED',
        entityType: 'User',
        entityId: id,
        before: previous,
        after: updated,
      })
      return updated
    }, { targetId: id, lockAdminCount: data.role !== undefined || data.active !== undefined })
    res.json(userProfile(user))
  })

  router.put('/:id/packages', validate({ params: userIdParams, body: assignmentsBody }), async (_req, res) => {
    const { actor, input } = res.locals
    const { id } = input.params
    const { packageIds } = input.body
    const user = await adminWrite(prisma, actor, async (tx) => {
      const target = await findUser(tx, id)
      if (target.role === 'ADMIN' && packageIds.length) {
        throw new HttpError(422, 'ADMIN_HAS_GLOBAL_ACCESS', 'Administrators already have global setup access')
      }
      await replaceMemberships(tx, actor, target, packageIds)
      return findUser(tx, id)
    }, { targetId: id })
    res.json({ userId: user.id, packageIds: userProfile(user).packageIds })
  })

  return router
}
