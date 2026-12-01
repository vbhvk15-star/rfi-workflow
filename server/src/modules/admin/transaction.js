import { lockAuthenticatedUser } from '../../locks.js'

export function adminWrite(prisma, actor, work, { targetId, lockAdminCount = false } = {}) {
  return prisma.$transaction(async (tx) => {
    if (lockAdminCount) {
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(481701, 2)`
    }
    await lockAuthenticatedUser(tx, actor, targetId)
    return work(tx)
  })
}
