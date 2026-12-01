import { HttpError } from '../../middleware/errors.js'
import { packageScope } from '../auth/authorization.js'
import { reportTime } from '../rfis/queries.js'
import { overdueWhere } from './monitoring.js'

export const packageSelect = {
  id: true,
  code: true,
  name: true,
  lengthM: true,
  planVersion: true,
  layers: { orderBy: { position: 'asc' }, select: { id: true, code: true, name: true, position: true } },
}

export async function findPackage(db, actor, id) {
  const roadPackage = await db.package.findFirst({ where: { id, ...packageScope(actor) }, select: packageSelect })
  if (!roadPackage) throw new HttpError(404, 'NOT_FOUND', 'Package not found')
  return roadPackage
}

export function readSnapshot(prisma, work) {
  return prisma.$transaction(async (tx) => work(tx, await reportTime(tx)), { isolationLevel: 'RepeatableRead' })
}

export function groupBy(items, key) {
  const groups = new Map()
  for (const item of items) {
    const value = item[key]
    if (!groups.has(value)) groups.set(value, [])
    groups.get(value).push(item)
  }
  return groups
}

export function loadSegments(db, packageIds, approvedOnly = false) {
  return db.rfiSegment.findMany({
    where: { packageId: { in: packageIds }, disposition: approvedOnly ? 'APPROVED' : undefined },
    select: {
      packageId: true, layerId: true, fromM: true, toM: true, disposition: true, approvedAt: true,
      revision: {
        select: {
          id: true, state: true, revisionNo: true, submittedAt: true,
          series: { select: { serialNo: true } },
        },
      },
    },
    orderBy: [{ fromM: 'asc' }, { toM: 'asc' }, { revisionId: 'asc' }],
  })
}

export function loadPlans(db, packageIds) {
  return db.monthlyPlan.findMany({
    where: { packageId: { in: packageIds } },
    orderBy: [{ month: 'asc' }, { layerId: 'asc' }],
  })
}

export function loadOverdue(db, packageIds, now) {
  return db.rfiRevision.findMany({
    where: { ...overdueWhere(now), series: { packageId: { in: packageIds } } },
    select: {
      id: true, state: true, revisionNo: true, submittedAt: true, scheduledFor: true,
      series: { select: { packageId: true, layerId: true, serialNo: true, layer: { select: { code: true } } } },
      segments: { select: { fromM: true, toM: true }, orderBy: { fromM: 'asc' } },
    },
    orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
  })
}
