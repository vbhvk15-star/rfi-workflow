import { Prisma } from '../generated/prisma/client.ts'
import { tokenAccountSelect, unauthenticated } from './modules/auth/authorization.js'

export async function lockAuthenticatedUser(tx, actor, targetId) {
  const userIds = [...new Set([actor.id, targetId].filter(Boolean))].sort()
  for (const id of userIds) {
    if (id === targetId) {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${id}::uuid FOR UPDATE`
    } else {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${id}::uuid FOR SHARE`
    }
  }

  const current = await tx.user.findUnique({ where: { id: actor.id }, select: tokenAccountSelect })
  if (!current?.active || current.role !== actor.role || current.authVersion !== actor.authVersion) {
    throw unauthenticated()
  }
}

export async function lockPackages(tx, packageIds) {
  if (packageIds.length === 0) return []
  const ids = Prisma.join(packageIds.map((id) => Prisma.sql`${id}::uuid`))
  return tx.$queryRaw`SELECT id FROM packages WHERE id IN (${ids}) ORDER BY id FOR UPDATE`
}
