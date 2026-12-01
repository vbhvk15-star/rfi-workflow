import { packageScope } from '../auth/authorization.js'
import { groupBy, loadPlans, loadSegments, packageSelect, readSnapshot } from './data.js'
import { calculateLayerProgress } from './metrics.js'
import { findStuckStretches, overdueWhere } from './monitoring.js'

export function getDashboard(prisma, actor) {
  return readSnapshot(prisma, async (tx, now) => {
    const base = { role: actor.role, asOf: now }
    if (actor.role === 'ADMIN') {
      const users = await tx.user.groupBy({ by: ['role', 'active'], _count: { _all: true } })
      return {
        ...base,
        users: users.map(({ role, active, _count }) => ({ role, active, count: _count._all })),
        packageCount: await tx.package.count(),
        layerCount: await tx.packageLayer.count(),
        assignmentCount: await tx.packageMember.count(),
      }
    }

    const packages = await tx.package.findMany({
      where: packageScope(actor), select: packageSelect, orderBy: { code: 'asc' },
    })
    const packageIds = packages.map(({ id }) => id)
    if (actor.role === 'PROJECT_MANAGER') return { ...base, packages: await managerPackages(tx, packages, packageIds, now) }

    const scope = { series: { packageId: { in: packageIds } } }
    const rows = await tx.rfiRevision.groupBy({ by: ['state'], where: scope, _count: { _all: true } })
    const counts = Object.fromEntries(rows.map(({ state, _count }) => [state, _count._all]))
    const visiblePackages = packages.map(({ id, code, name }) => ({ id, code, name }))
    if (actor.role === 'CONTRACTOR') {
      const correctionDraftCount = await tx.rfiRevision.count({ where: { ...scope, state: 'DRAFT', revisionNo: { gt: 0 } } })
      return {
        ...base, packages: visiblePackages, countsByState: counts,
        correctionDraftCount,
        requiresCorrectionCount: correctionDraftCount + await tx.rfiRevision.count({
          where: { ...scope, state: 'REJECTED', successor: null },
        }),
      }
    }
    return {
      ...base, packages: visiblePackages,
      queue: {
        submittedCount: counts.SUBMITTED ?? 0,
        scheduledCount: counts.SCHEDULED ?? 0,
        awaitingDecisionCount: counts.INSPECTED ?? 0,
        overdueInspectionCount: await tx.rfiRevision.count({ where: { ...scope, ...overdueWhere(now) } }),
      },
    }
  })
}

async function managerPackages(tx, packages, ids, now) {
  const segments = groupBy(await loadSegments(tx, ids), 'packageId')
  const plans = groupBy(await loadPlans(tx, ids), 'packageId')
  const pending = await tx.rfiRevision.findMany({
    where: { ...overdueWhere(now), series: { packageId: { in: ids } } },
    select: { series: { select: { packageId: true } } },
  })
  const overdue = groupBy(pending.map(({ series }) => series), 'packageId')
  return packages.map((roadPackage) => {
    const { id, code, name, lengthM, layers } = roadPackage
    const byLayer = groupBy(segments.get(id) ?? [], 'layerId')
    const layerPlans = groupBy(plans.get(id) ?? [], 'layerId')
    return {
      id, code, name, lengthM,
      layers: layers.map((layer) => calculateLayerProgress(
        layer, lengthM, byLayer.get(layer.id) ?? [], layerPlans.get(layer.id) ?? [], now, false,
      )),
      stuckStretchCount: findStuckStretches(layers, byLayer, now).length,
      overdueInspectionCount: overdue.get(id)?.length ?? 0,
    }
  })
}
