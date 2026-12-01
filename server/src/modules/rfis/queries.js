import { Prisma } from '../../../generated/prisma/client.ts'
import { formatChainage } from '../../chainage.js'
import { HttpError } from '../../middleware/errors.js'
import { packageScope } from '../auth/authorization.js'
import { formatRfiNumber } from './number.js'

const waitingStates = ['SUBMITTED', 'SCHEDULED']
const hourMs = 60 * 60 * 1000

export const revisionInclude = {
  series: {
    include: {
      layer: { select: { id: true, code: true, position: true, package: { select: { code: true } } } },
    },
  },
  segments: { orderBy: [{ fromM: 'asc' }, { id: 'asc' }] },
}

export function revisionView(revision) {
  const { series, segments, ...fields } = revision
  const { layer, packageId, layerId, serialNo } = series
  const packageCode = layer.package.code
  return {
    ...fields,
    number: formatRfiNumber(packageCode, layer.code, serialNo, revision.revisionNo),
    packageId,
    packageCode,
    layerId,
    layerCode: layer.code,
    ranges: segments.map(({ id, fromM, toM, disposition, approvedAt }) => ({
      id, fromM, toM, disposition, approvedAt,
      fromLabel: formatChainage(fromM),
      toLabel: formatChainage(toM),
    })),
  }
}

export async function reportTime(db) {
  const [{ now }] = await db.$queryRaw`SELECT clock_timestamp() AS now`
  return now
}

function overdueAt(now) {
  return new Date(now.getTime() - 48 * hourMs)
}

export async function listRfis(prisma, actor, filters) {
  const { packageId, layerId, state, search, fromM, toM, overdue, needsCorrection, sort, page, pageSize } = filters
  return prisma.$transaction(async (tx) => {
    const now = await reportTime(tx)
    const cutoff = overdueAt(now)
    const predicates = [Prisma.sql`m.user_id = ${actor.id}::uuid`]
    if (packageId) predicates.push(Prisma.sql`s.package_id = ${packageId}::uuid`)
    if (layerId) predicates.push(Prisma.sql`s.layer_id = ${layerId}::uuid`)
    if (state) predicates.push(Prisma.sql`r.state = ${state}::"RfiState"`)
    if (sort === 'inspection') predicates.push(Prisma.sql`r.inspected_at IS NOT NULL`)
    if (needsCorrection) predicates.push(Prisma.sql`(
      (r.state = 'DRAFT' AND r.revision_no > 0) OR
      (r.state = 'REJECTED' AND NOT EXISTS (SELECT 1 FROM rfi_revisions next WHERE next.previous_id = r.id AND next.series_id = r.series_id))
    )`)
    if (fromM !== undefined) {
      predicates.push(Prisma.sql`EXISTS (
        SELECT 1 FROM rfi_segments g WHERE g.revision_id = r.id AND g.from_m < ${toM} AND g.to_m > ${fromM}
      )`)
    }
    if (overdue !== undefined) {
      const overdueFilter = Prisma.sql`r.state IN ('SUBMITTED', 'SCHEDULED') AND r.submitted_at < ${cutoff}`
      predicates.push(overdue ? overdueFilter : Prisma.sql`NOT (${overdueFilter})`)
    }
    if (search) {
      // Compute the same number as revisionView, including serials longer than four digits.
      predicates.push(Prisma.sql`strpos(lower(
        p.code || '/' || l.code || '/' ||
        lpad(s.serial_no::text, greatest(4, length(s.serial_no::text)), '0') ||
        CASE WHEN r.revision_no = 0 THEN '' ELSE '/R' || r.revision_no::text END
      ), lower(${search})) > 0`)
    }

    const source = Prisma.sql`
      FROM rfi_revisions r
      JOIN rfi_series s ON s.id = r.series_id
      JOIN packages p ON p.id = s.package_id
      JOIN package_layers l ON l.id = s.layer_id
      JOIN package_members m ON m.package_id = s.package_id
      WHERE ${Prisma.join(predicates, ' AND ')}
    `
    const [{ total }] = await tx.$queryRaw`SELECT count(*)::int AS total ${source}`
    const order = sort === 'inspection' ? Prisma.sql`r.inspected_at DESC` : Prisma.sql`r.created_at DESC`
    const ids = await tx.$queryRaw`SELECT r.id ${source}
      ORDER BY ${order}, r.id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
    `
    const rows = await tx.rfiRevision.findMany({
      where: { id: { in: ids.map(({ id }) => id) } },
      include: revisionInclude,
    })
    const byId = new Map(rows.map((row) => [row.id, row]))
    return {
      items: ids.map(({ id }) => {
        const row = byId.get(id)
        return {
          ...revisionView(row),
          submittedAgeHours: row.submittedAt ? Math.floor((now - row.submittedAt) / hourMs) : null,
          overdue: waitingStates.includes(row.state) && row.submittedAt < cutoff,
        }
      }),
      pagination: { page, pageSize, total },
    }
  }, { isolationLevel: 'RepeatableRead' })
}

export function revisionScope(actor, id) {
  return { id, series: { layer: { package: packageScope(actor) } } }
}

export function rfiNotFound() {
  return new HttpError(404, 'NOT_FOUND', 'RFI not found')
}

export async function getRfi(prisma, actor, id) {
  return prisma.$transaction(async (tx) => {
    const revision = await tx.rfiRevision.findFirst({
      where: revisionScope(actor, id),
      include: revisionInclude,
    })
    if (!revision) throw rfiNotFound()

    const history = await tx.rfiRevision.findMany({
      where: { seriesId: revision.seriesId },
      orderBy: { revisionNo: 'asc' },
      include: revisionInclude,
    })
    const auditHistory = await tx.auditEvent.findMany({
      where: {
        packageId: revision.series.packageId,
        OR: [
          { entityType: 'RfiSeries', entityId: revision.seriesId },
          { entityType: 'RfiRevision', entityId: { in: history.map((row) => row.id) } },
        ],
      },
      select: {
        id: true, entityType: true, entityId: true, actorId: true, action: true,
        occurredAt: true, before: true, after: true,
      },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
    })
    return { ...revisionView(revision), history: history.map(revisionView), auditHistory }
  }, { isolationLevel: 'RepeatableRead' })
}
