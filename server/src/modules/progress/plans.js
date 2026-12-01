import { parse } from 'csv-parse/sync'
import { recordAudit } from '../../audit.js'
import { lockAuthenticatedUser, lockPackages } from '../../locks.js'
import { HttpError } from '../../middleware/errors.js'
import { reportTime } from '../rfis/queries.js'
import { findPackage, groupBy, loadPlans } from './data.js'

export const monthPattern = /^(?!0000)\d{4}-(?:0[1-9]|1[0-2])$/
const header = ['month', 'layerCode', 'targetKm']

function invalidPlan(issues) {
  return new HttpError(422, 'INVALID_MONTHLY_PLAN', 'Review the monthly plan entries', { issues })
}

export function parsePlanCsv(body) {
  let records
  try {
    records = parse(body, { bom: true, trim: true, skip_empty_lines: true, relax_column_count: true, info: true })
  } catch (error) {
    throw invalidPlan([{ row: error.lines ?? 1, message: 'Invalid CSV quoting or record format' }])
  }
  const [first, ...rows] = records
  if (!first || first.record.length !== header.length || header.some((name, index) => first.record[index] !== name)) {
    throw invalidPlan([{ row: first?.info.lines ?? 1, message: 'Expected header month,layerCode,targetKm' }])
  }
  if (rows.length === 0) throw invalidPlan([{ row: first.info.lines, message: 'Include at least one target row' }])
  const issues = rows.filter(({ record }) => record.length !== header.length)
    .map(({ info }) => ({ row: info.lines, message: 'Provide exactly three columns' }))
  if (issues.length) throw invalidPlan(issues)
  return rows.map(({ record: [month, layerCode, targetKm], info }) => ({ month, layerCode, targetKm, row: info.lines }))
}

function targetMetres(value) {
  const match = /^(\d+)(?:\.(\d{1,3}))?$/.exec(String(value).trim())
  if (!match) return null
  const metres = Number(match[1]) * 1000 + Number((match[2] ?? '').padEnd(3, '0'))
  return Number.isSafeInteger(metres) ? metres : null
}

function normalizeTargets(entries, roadPackage) {
  const layerByCode = new Map(roadPackage.layers.map((layer) => [layer.code, layer]))
  const seen = new Set()
  const issues = []
  const targets = []
  for (const { row, month, layerCode, targetKm } of entries) {
    if (!monthPattern.test(month)) issues.push({ row, field: 'month', message: 'Use a valid month in YYYY-MM format' })
    const layer = layerByCode.get(layerCode.trim().toUpperCase())
    if (!layer) issues.push({ row, field: 'layerCode', message: 'Layer does not belong to this package' })
    const targetM = targetMetres(targetKm)
    if (targetM === null || targetM > roadPackage.lengthM) {
      issues.push({ row, field: 'targetKm', message: `Enter 0 to ${roadPackage.lengthM / 1000} km with up to three decimal places` })
    }
    if (!layer) continue
    const key = `${month}:${layer.id}`
    if (seen.has(key)) issues.push({ row, month, layerCode: layer.code, message: 'Duplicate target for this month and layer' })
    seen.add(key)
    targets.push({ month, layerId: layer.id, targetM })
  }
  if (issues.length) throw invalidPlan(issues)
  return targets
}

function monthLabel(date) {
  return date.toISOString().slice(0, 7)
}

function viewMonths(rows, layers, months) {
  const byMonth = groupBy(rows, 'month')
  const layerById = new Map(layers.map((layer) => [layer.id, layer]))
  return months.map((month) => ({
    month,
    targets: (byMonth.get(month) ?? []).map(({ layerId, targetM }) => ({
      layerId, layerCode: layerById.get(layerId).code, targetM, targetKm: targetM / 1000,
    })).sort((first, second) => layerById.get(first.layerId).position - layerById.get(second.layerId).position),
  }))
}

export async function getPlans(tx, roadPackage) {
  const rows = (await loadPlans(tx, [roadPackage.id])).map((row) => ({ ...row, month: monthLabel(row.month) }))
  return {
    packageId: roadPackage.id,
    planVersion: roadPackage.planVersion,
    months: viewMonths(rows, roadPackage.layers, [...new Set(rows.map(({ month }) => month))]),
  }
}

export async function replacePlan(prisma, actor, packageId, expectedPlanVersion, entries, months) {
  return prisma.$transaction(async (tx) => {
    await lockAuthenticatedUser(tx, actor)
    await findPackage(tx, actor, packageId)
    await lockPackages(tx, [packageId])
    const roadPackage = await findPackage(tx, actor, packageId)
    const { layers, planVersion, lengthM } = roadPackage
    if (expectedPlanVersion !== planVersion) {
      throw new HttpError(409, 'PLAN_CHANGED', 'The plan has changed. Refresh and try again.', { planVersion })
    }
    const targets = normalizeTargets(entries, roadPackage)
    const replaceMonths = months ?? [...new Set(targets.map(({ month }) => month))].sort()
    const selected = new Set(replaceMonths)
    const current = (await loadPlans(tx, [packageId])).map((row) => ({ ...row, month: monthLabel(row.month) }))
    const resulting = [...current.filter(({ month }) => !selected.has(month)), ...targets]
    const validation = layers.flatMap((layer) => {
      const totalM = resulting.filter(({ layerId }) => layerId === layer.id).reduce((sum, row) => sum + row.targetM, 0)
      return totalM <= lengthM ? [] : [{
        layerCode: layer.code, totalM, message: 'Cumulative target exceeds the package length',
      }]
    })
    if (validation.length) throw invalidPlan(validation)

    const before = viewMonths(current, layers, replaceMonths)
    const after = viewMonths(targets, layers, replaceMonths)
    const changed = new Set(replaceMonths.filter((_, index) => JSON.stringify(before[index]) !== JSON.stringify(after[index])))
    if (!changed.size) return { packageId, planVersion, months: after }

    const now = await reportTime(tx)
    await tx.monthlyPlan.deleteMany({
      where: { packageId, month: { in: [...changed].map((month) => new Date(`${month}-01T00:00:00.000Z`)) } },
    })
    const rows = targets.filter(({ month }) => changed.has(month))
    if (rows.length) {
      await tx.monthlyPlan.createMany({
        data: rows.map(({ month, layerId, targetM }) => ({
          packageId, layerId, month: new Date(`${month}-01T00:00:00.000Z`), targetM, updatedBy: actor.id, updatedAt: now,
        })),
      })
    }
    const updated = await tx.package.update({
      where: { id: packageId }, data: { planVersion: { increment: 1 } }, select: { planVersion: true },
    })
    await recordAudit(tx, {
      actorId: actor.id, action: 'MONTHLY_PLAN_REPLACED', entityType: 'MonthlyPlan',
      entityId: packageId, packageId, occurredAt: now,
      before: { planVersion, months: before.filter(({ month }) => changed.has(month)) },
      after: { planVersion: updated.planVersion, months: after.filter(({ month }) => changed.has(month)) },
    })
    return { packageId, planVersion: updated.planVersion, months: after }
  }, { isolationLevel: 'ReadCommitted' })
}
