import { formatChainage, mergeIntervals, uncoveredRanges } from '../../chainage.js'
import { formatRfiNumber } from '../rfis/number.js'
import { isApprovedSegment } from './metrics.js'

const hourMs = 3600000
const activeInspection = ['SUBMITTED', 'SCHEDULED', 'INSPECTED']

export function overdueWhere(now) {
  return {
    state: { in: ['SUBMITTED', 'SCHEDULED'] },
    submittedAt: { lt: new Date(now.getTime() - 48 * hourMs) },
    inspectedAt: null,
  }
}

export function chainageView({ fromM, toM }) {
  return { fromM, toM, fromLabel: formatChainage(fromM), toLabel: formatChainage(toM) }
}

function segmentPriority(segment) {
  if (isApprovedSegment(segment)) return 3
  if (segment.disposition === 'RESERVED' && activeInspection.includes(segment.revision.state)) return 2
  if (segment.disposition === 'REJECTED') return 1
  return 0
}

const stripStatuses = ['NOT_STARTED', 'REJECTED', 'UNDER_INSPECTION', 'APPROVED']

export function buildLayerStrip(roadPackage, layer, segments) {
  const boundaries = new Map([[0, { entering: [], leaving: [] }], [roadPackage.lengthM, { entering: [], leaving: [] }]])
  for (const segment of segments) {
    for (const position of [segment.fromM, segment.toM]) {
      if (!boundaries.has(position)) boundaries.set(position, { entering: [], leaving: [] })
    }
    boundaries.get(segment.fromM).entering.push(segment)
    boundaries.get(segment.toM).leaving.push(segment)
  }

  const positions = [...boundaries.keys()].sort((first, second) => first - second)
  const active = new Set()
  const runs = []
  for (let index = 0; index < positions.length - 1; index++) {
    const fromM = positions[index]
    const { entering, leaving } = boundaries.get(fromM)
    for (const segment of leaving) active.delete(segment)
    for (const segment of entering) active.add(segment)
    let priority = 0
    const references = new Map()
    for (const segment of active) {
      const { revision } = segment
      priority = Math.max(priority, segmentPriority(segment))
      references.set(revision.id, {
        id: revision.id,
        number: formatRfiNumber(roadPackage.code, layer.code, revision.series.serialNo, revision.revisionNo),
        state: revision.state,
      })
    }
    runs.push({
      ...chainageView({ fromM, toM: positions[index + 1] }),
      layerId: layer.id,
      layerCode: layer.code,
      status: stripStatuses[priority],
      rfis: [...references.values()].sort((first, second) => first.number.localeCompare(second.number)),
    })
  }
  return { ...layer, segments: runs }
}

export function findStuckStretches(layers, segmentsByLayer, now) {
  const stuck = []
  const cutoff = now.getTime() - 30 * 24 * hourMs
  for (let index = 0; index < layers.length - 1; index++) {
    const layer = layers[index]
    const next = layers[index + 1]
    const started = mergeIntervals((segmentsByLayer.get(next.id) ?? [])
      .filter(({ revision }) => revision.submittedAt !== null && revision.submittedAt <= now))
    const approvals = (segmentsByLayer.get(layer.id) ?? [])
      .filter((segment) => isApprovedSegment(segment) && segment.approvedAt.getTime() < cutoff)
      .sort((first, second) => first.fromM - second.fromM)
    let startIndex = 0
    for (const approval of approvals) {
      while (startIndex < started.length && started[startIndex].toM <= approval.fromM) startIndex++
      let endIndex = startIndex
      while (endIndex < started.length && started[endIndex].fromM < approval.toM) endIndex++
      for (const gap of uncoveredRanges(approval, started.slice(startIndex, endIndex))) {
        stuck.push({
          ...chainageView(gap),
          layerId: layer.id,
          layerCode: layer.code,
          nextLayerId: next.id,
          nextLayerCode: next.code,
          approvedRfiId: approval.revision.id,
          approvedAt: approval.approvedAt,
          ageHours: Math.floor((now - approval.approvedAt) / hourMs),
        })
      }
    }
  }
  return stuck
}

export function overdueView(revision, roadPackage, now) {
  const { series } = revision
  return {
    id: revision.id,
    number: formatRfiNumber(roadPackage.code, series.layer.code, series.serialNo, revision.revisionNo),
    layerId: series.layerId,
    layerCode: series.layer.code,
    state: revision.state,
    submittedAt: revision.submittedAt,
    scheduledFor: revision.scheduledFor,
    waitingHours: Math.floor((now - revision.submittedAt) / hourMs),
    ranges: revision.segments.map(chainageView),
  }
}
