import { formatChainage, intersection, isValidInterval, mergeIntervals, uncoveredRanges } from '../../chainage.js'
import { HttpError } from '../../middleware/errors.js'

const hourMs = 60 * 60 * 1000

function overlappingIntervals(ranges) {
  return ranges.map(({ fromM, toM }) => ({ fromM: { lt: toM }, toM: { gt: fromM } }))
}

function describeRange({ fromM, toM }) {
  return `${formatChainage(fromM)} to ${formatChainage(toM)}`
}

function curingRanges(ranges, approvals, waitHours, now) {
  const waiting = new Map()
  for (const approval of approvals) {
    const readyAt = approval.approvedAt.getTime() + waitHours * hourMs
    if (readyAt <= now.getTime()) continue
    for (const range of ranges) {
      const overlap = intersection(range, approval)
      if (!overlap) continue
      if (!waiting.has(readyAt)) waiting.set(readyAt, [])
      waiting.get(readyAt).push(overlap)
    }
  }
  return [...waiting.entries()].flatMap(([readyAt, segments]) => mergeIntervals(segments).map((segment) => ({
    ...segment, waitHours, readyAt: new Date(readyAt).toISOString(),
  }))).sort((first, second) => first.fromM - second.fromM || first.toM - second.toM)
}

async function assertPrerequisite(tx, packageId, layer, ranges, now) {
  if (layer.position === 1) return

  const lower = await tx.packageLayer.findUnique({
    where: { packageId_position: { packageId, position: layer.position - 1 } },
    select: { id: true, code: true, curingRule: { select: { waitHours: true } } },
  })
  if (!lower) throw new HttpError(409, 'INVALID_LAYER_ORDER', 'The immediate lower layer is missing from the package setup')

  const approvals = await tx.rfiSegment.findMany({
    where: { packageId, layerId: lower.id, disposition: 'APPROVED', OR: overlappingIntervals(ranges) },
    select: { fromM: true, toM: true, approvedAt: true },
  })
  const missingRanges = mergeIntervals(ranges.flatMap((range) => uncoveredRanges(range, approvals)))
  const stillCuring = curingRanges(ranges, approvals, lower.curingRule?.waitHours ?? 0, now)
  if (!missingRanges.length && !stillCuring.length) return

  const messages = []
  if (missingRanges.length) {
    messages.push(`${lower.code} not approved on ${missingRanges.map(describeRange).join(', ')}.`)
  }
  if (stillCuring.length) {
    messages.push(`${lower.code} still curing on ${stillCuring.map((range) => `${describeRange(range)} until ${range.readyAt}`).join(', ')}.`)
  }
  throw new HttpError(422, 'LAYER_PREREQUISITE_NOT_MET', messages.join(' '), {
    lowerLayerCode: lower.code, missingRanges, curingRanges: stillCuring,
  })
}

export async function assertAcceptance(tx, { roadPackage, layer, ranges, excludeRevisionId, now }) {
  if (!ranges.length || ranges.some((range) => !isValidInterval(range, roadPackage.lengthM))) {
    throw new HttpError(422, 'INVALID_CHAINAGE', `Each range must run forward within 0+000 to ${formatChainage(roadPackage.lengthM)}`)
  }

  await assertPrerequisite(tx, roadPackage.id, layer, ranges, now)

  const overlaps = await tx.rfiSegment.findMany({
    where: {
      packageId: roadPackage.id,
      layerId: layer.id,
      revisionId: excludeRevisionId ? { not: excludeRevisionId } : undefined,
      disposition: { in: ['RESERVED', 'APPROVED'] },
      OR: overlappingIntervals(ranges),
    },
    select: { revisionId: true, fromM: true, toM: true },
    orderBy: [{ fromM: 'asc' }, { revisionId: 'asc' }],
  })
  if (overlaps.length) {
    const conflicts = overlaps.flatMap((segment) => ranges
      .map((range) => intersection(segment, range))
      .filter(Boolean)
      .map((range) => ({ revisionId: segment.revisionId, ...range })))
    throw new HttpError(409, 'RFI_RANGE_OVERLAP', 'The range overlaps another open or approved RFI for this layer', { conflicts })
  }
}
