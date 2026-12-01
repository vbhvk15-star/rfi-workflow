import { recordAudit } from '../../audit.js'
import { isValidInterval, splitInterval } from '../../chainage.js'
import { lockAuthenticatedUser, lockPackages } from '../../locks.js'
import { HttpError } from '../../middleware/errors.js'
import { packageScope } from '../auth/authorization.js'
import { assertAcceptance } from './acceptance.js'
import { reportTime, revisionInclude, revisionScope, revisionView, rfiNotFound } from './queries.js'

const requiredState = {
  edit: 'DRAFT',
  submit: 'DRAFT',
  schedule: 'SUBMITTED',
  inspect: 'SCHEDULED',
  decide: 'INSPECTED',
  revise: 'REJECTED',
}

async function accessiblePackage(tx, actor, packageId) {
  const roadPackage = await tx.package.findFirst({
    where: { id: packageId, ...packageScope(actor) },
    select: { id: true, lengthM: true },
  })
  if (!roadPackage) throw new HttpError(404, 'NOT_FOUND', 'Package not found')
  return roadPackage
}

async function rfiTransaction(prisma, actor, locatePackage, work) {
  try {
    return await prisma.$transaction(async (tx) => {
      await lockAuthenticatedUser(tx, actor)
      const packageId = await locatePackage(tx)
      await lockPackages(tx, [packageId])
      const roadPackage = await accessiblePackage(tx, actor, packageId)
      return work(tx, roadPackage, await reportTime(tx))
    }, { isolationLevel: 'ReadCommitted' })
  } catch (error) {
    const sqlState = error.meta?.driverAdapterError?.cause?.originalCode ?? error.meta?.code
    if (sqlState === '23P01') {
      throw new HttpError(409, 'RFI_RANGE_OVERLAP', 'Another open or approved RFI claimed this range. Refresh and try again.')
    }
    if (error.code === 'P2034' || sqlState === '40001' || sqlState === '40P01') {
      throw new HttpError(503, 'RFI_WRITE_RETRY', 'The database rolled back a concurrent write. Refresh and try again.')
    }
    throw error
  }
}

function assertOperation(revision, action, expectedVersion) {
  const { state, version } = revision
  if (version !== expectedVersion) {
    throw new HttpError(409, 'RFI_CHANGED', 'This RFI has changed. Refresh it and try again.', { state, version })
  }
  if (state !== requiredState[action]) {
    throw new HttpError(409, 'INVALID_RFI_STATE', `Cannot ${action} an RFI in state ${state}`, {
      state, requiredState: requiredState[action],
    })
  }
}

async function withRevision(prisma, actor, id, action, expectedVersion, work) {
  return rfiTransaction(prisma, actor, async (tx) => {
    const reference = await tx.rfiRevision.findFirst({
      where: revisionScope(actor, id),
      select: { series: { select: { packageId: true } } },
    })
    if (!reference) throw rfiNotFound()
    return reference.series.packageId
  }, async (tx, roadPackage, now) => {
    const revision = await tx.rfiRevision.findFirst({
      where: { id, series: { packageId: roadPackage.id } },
      include: revisionInclude,
    })
    if (!revision) throw rfiNotFound()
    assertOperation(revision, action, expectedVersion)
    return work(tx, revision, roadPackage, now)
  })
}

function rangesWithDisposition(revision, disposition) {
  if (!revision.segments.length || revision.segments.some((range) => range.disposition !== disposition)) {
    throw new HttpError(409, 'RFI_SEGMENTS_INVALID', 'The RFI does not have a complete set of ranges for this action')
  }
  return revision.segments.map(({ fromM, toM }) => ({ fromM, toM }))
}

async function auditRevision(tx, actor, action, now, after, previous) {
  await recordAudit(tx, {
    actorId: actor.id,
    action,
    entityType: 'RfiRevision',
    entityId: after.id,
    packageId: after.packageId,
    occurredAt: now,
    before: previous,
    after,
  })
}

async function addDraft(tx, actor, series, description, ranges, now, previous) {
  const draft = await tx.rfiRevision.create({
    data: {
      seriesId: series.id,
      revisionNo: previous ? previous.revisionNo + 1 : 0,
      previousId: previous?.id,
      description,
      createdBy: actor.id,
      createdAt: now,
      updatedAt: now,
    },
  })
  await insertSegments(tx, series, draft.id, ranges, 'RESERVED')
  const after = revisionView(await tx.rfiRevision.findUniqueOrThrow({ where: { id: draft.id }, include: revisionInclude }))
  await auditRevision(tx, actor, previous ? 'RFI_CORRECTION_CREATED' : 'RFI_CREATED', now, after)
  return after
}

async function updateRevision(tx, actor, revision, data, action, now) {
  const changed = await tx.rfiRevision.updateMany({
    where: { id: revision.id, version: revision.version, state: revision.state },
    data: { ...data, updatedAt: now, version: { increment: 1 } },
  })
  if (!changed.count) {
    const current = await tx.rfiRevision.findUnique({ where: { id: revision.id }, select: { state: true, version: true } })
    if (!current) throw rfiNotFound()
    throw new HttpError(409, 'RFI_CHANGED', 'This RFI has changed. Refresh it and try again.', current)
  }
  const updated = await tx.rfiRevision.findUniqueOrThrow({ where: { id: revision.id }, include: revisionInclude })
  const after = revisionView(updated)
  await auditRevision(tx, actor, action, now, after, revisionView(revision))
  return after
}

function insertSegments(tx, series, revisionId, ranges, disposition, approvedAt) {
  return tx.rfiSegment.createMany({
    data: ranges.map(({ fromM, toM }) => ({
      revisionId, seriesId: series.id, packageId: series.packageId, layerId: series.layerId,
      fromM, toM, disposition, approvedAt,
    })),
  })
}

export function createRfi(prisma, actor, { packageId, layerId, fromM, toM, description }) {
  return rfiTransaction(prisma, actor, async (tx) => (await accessiblePackage(tx, actor, packageId)).id,
    async (tx, roadPackage, now) => {
      const layer = await tx.packageLayer.findUnique({ where: { packageId_id: { packageId, id: layerId } } })
      if (!layer) throw new HttpError(404, 'NOT_FOUND', 'Layer not found in this package')
      const ranges = [{ fromM, toM }]
      await assertAcceptance(tx, { roadPackage, layer, ranges, now })
      const previous = await tx.rfiSeries.findFirst({
        where: { packageId, layerId },
        orderBy: { serialNo: 'desc' },
        select: { serialNo: true },
      })
      const series = await tx.rfiSeries.create({ data: { packageId, layerId, serialNo: (previous?.serialNo ?? 0) + 1 } })
      return addDraft(tx, actor, series, description, ranges, now)
    },
  )
}

export function editRfi(prisma, actor, id, { expectedVersion, fromM, toM, description }) {
  return withRevision(prisma, actor, id, 'edit', expectedVersion, async (tx, revision, roadPackage, now) => {
    const ranges = rangesWithDisposition(revision, 'RESERVED')
    const editRange = fromM !== undefined || toM !== undefined
    if (editRange && revision.revisionNo > 0) {
      throw new HttpError(422, 'CORRECTION_RANGE_FIXED', 'A correction must retain its rejected ranges')
    }
    if (editRange && ranges.length !== 1) {
      throw new HttpError(409, 'RFI_SEGMENTS_INVALID', 'An original draft must have one range')
    }
    const candidate = editRange ? [{ fromM: fromM ?? ranges[0].fromM, toM: toM ?? ranges[0].toM }] : ranges
    await assertAcceptance(tx, { roadPackage, layer: revision.series.layer, ranges: candidate, excludeRevisionId: id, now })
    const changedRange = editRange && (candidate[0].fromM !== ranges[0].fromM || candidate[0].toM !== ranges[0].toM)
    if (!changedRange && (description === undefined || description === revision.description)) return revisionView(revision)
    if (changedRange) {
      await tx.rfiSegment.update({ where: { id: revision.segments[0].id }, data: candidate[0] })
    }
    return updateRevision(tx, actor, revision, { description }, 'RFI_DRAFT_UPDATED', now)
  })
}

export function reviseRfi(prisma, actor, id, { expectedVersion }) {
  return withRevision(prisma, actor, id, 'revise', expectedVersion, async (tx, revision, roadPackage, now) => {
    const successor = await tx.rfiRevision.findUnique({
      where: { seriesId_previousId: { seriesId: revision.seriesId, previousId: id } },
      select: { id: true },
    })
    if (successor) {
      throw new HttpError(409, 'RFI_REVISION_EXISTS', 'A correction already exists for this RFI', { revisionId: successor.id })
    }
    const ranges = rangesWithDisposition(revision, 'REJECTED')
    await assertAcceptance(tx, { roadPackage, layer: revision.series.layer, ranges, now })
    return addDraft(tx, actor, revision.series, revision.description, ranges, now, revision)
  })
}

export function advanceRfi(prisma, actor, id, action, input) {
  return withRevision(prisma, actor, id, action, input.expectedVersion, async (tx, revision, roadPackage, now) => {
    const ranges = rangesWithDisposition(revision, 'RESERVED')
    switch (action) {
      case 'submit':
        await assertAcceptance(tx, { roadPackage, layer: revision.series.layer, ranges, excludeRevisionId: id, now })
        return updateRevision(tx, actor, revision, { state: 'SUBMITTED', submittedAt: now }, 'RFI_SUBMITTED', now)
      case 'schedule':
        return updateRevision(tx, actor, revision, {
          state: 'SCHEDULED', scheduledAt: now, scheduledFor: input.scheduledFor, scheduledBy: actor.id,
        }, 'RFI_SCHEDULED', now)
      case 'inspect':
        return updateRevision(tx, actor, revision, {
          state: 'INSPECTED', inspectedAt: now, inspectedBy: actor.id, inspectionNotes: input.notes,
        }, 'RFI_INSPECTED', now)
      case 'decide':
        return decideRfi(tx, actor, revision, input, now)
      default:
        throw new Error(`Unknown RFI action: ${action}`)
    }
  })
}

async function decideRfi(tx, actor, revision, input, now) {
  const { outcome, reason } = input
  if (outcome === 'PARTLY_APPROVED') {
    return partlyApprove(tx, actor, revision, input.approvedRange, reason, now)
  }
  await tx.rfiSegment.updateMany({
    where: { revisionId: revision.id, disposition: 'RESERVED' },
    data: { disposition: outcome, approvedAt: outcome === 'APPROVED' ? now : null },
  })
  const decided = await updateRevision(tx, actor, revision, {
    state: outcome, decidedBy: actor.id, decidedAt: now, rejectionReason: reason,
  }, `RFI_${outcome}`, now)
  return { revision: decided }
}

async function partlyApprove(tx, actor, revision, approvedRange, reason, now) {
  const source = revision.segments.find((segment) =>
    segment.fromM <= approvedRange.fromM && segment.toM >= approvedRange.toM,
  )
  if (!source || !isValidInterval(approvedRange)) {
    throw new HttpError(422, 'INVALID_APPROVAL_RANGE', 'The approved range must lie entirely inside one requested interval')
  }
  const rejected = revision.segments.flatMap((segment) =>
    segment.id === source.id ? splitInterval(segment, approvedRange) : [{ fromM: segment.fromM, toM: segment.toM }],
  )
  if (!rejected.length) {
    throw new HttpError(422, 'INVALID_APPROVAL_RANGE', 'A partial decision must leave a rejected portion')
  }

  // Replace the original reservations before reserving the rejected scope for its correction.
  await tx.rfiSegment.deleteMany({ where: { revisionId: revision.id, disposition: 'RESERVED' } })
  await insertSegments(tx, revision.series, revision.id, [approvedRange], 'APPROVED', now)
  await insertSegments(tx, revision.series, revision.id, rejected, 'REJECTED')
  const decided = await updateRevision(tx, actor, revision, {
    state: 'PARTLY_APPROVED', decidedBy: actor.id, decidedAt: now, rejectionReason: reason,
  }, 'RFI_PARTLY_APPROVED', now)
  const correctionDraft = await addDraft(tx, actor, revision.series, revision.description, rejected, now, revision)
  return { revision: decided, correctionDraft }
}
