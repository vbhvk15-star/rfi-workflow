import { calculateLayerProgress } from '../src/modules/progress/metrics.js'
import { buildLayerStrip, findStuckStretches, overdueWhere } from '../src/modules/progress/monitoring.js'

const bottom = { id: 'emb', code: 'EMB', name: 'Embankment', position: 1 }
const upper = { id: 'sub', code: 'SUB', name: 'Subgrade', position: 2 }
const now = new Date('2026-02-09T20:00:00.000Z')

function segment(serialNo, fromM, toM, disposition, state, { approvedAt = null, submittedAt = null } = {}) {
  return {
    fromM, toM, disposition,
    approvedAt: approvedAt && new Date(approvedAt),
    revision: { id: `rfi-${serialNo}`, state, revisionNo: 0, series: { serialNo }, submittedAt: submittedAt && new Date(submittedAt) },
  }
}

function plan(month, targetM) {
  return { month: new Date(`${month}-01T00:00:00Z`), targetM }
}

test('deduplicates actual coverage and uses IST month boundaries and future plan points', () => {
  const segments = [
    segment(1, 0, 300, 'APPROVED', 'PARTLY_APPROVED', { approvedAt: '2026-01-31T18:29:59Z' }),
    segment(2, 200, 600, 'APPROVED', 'APPROVED', { approvedAt: '2026-01-31T18:30:00Z' }),
    segment(3, 600, 900, 'REJECTED', 'PARTLY_APPROVED'),
    segment(4, 900, 1200, 'RESERVED', 'SUBMITTED'),
  ]
  const result = calculateLayerProgress(bottom, 20000, segments, [
    plan('2026-01', 1000), plan('2026-02', 2800), plan('2026-04', 1200),
  ], now)
  expect(result).toMatchObject({ approvedM: 600, approvedKm: 0.6, remainingM: 19400, remainingKm: 19.4, completionPercent: 3, daysBehind: 23 })
  expect(result.series).toEqual([
    { date: '2026-01-31', plannedKm: 1, actualKm: 0.3 },
    { date: '2026-02-10', plannedKm: 2, actualKm: 0.6 },
    { date: '2026-02-28', plannedKm: 3.8, actualKm: null },
    { date: '2026-03-31', plannedKm: 3.8, actualKm: null },
    { date: '2026-04-30', plannedKm: 5, actualKm: null },
  ])
})

test('uses the pre-plan zero baseline, the latest day on a plateau, and null with no plan', () => {
  expect(calculateLayerProgress(bottom, 20000, [], [], now).daysBehind).toBeNull()
  expect(calculateLayerProgress(bottom, 20000, [], [plan('2026-02', 2800)], now).daysBehind).toBe(10)
  const segmentApproved = segment(1, 0, 1000, 'APPROVED', 'APPROVED', { approvedAt: '2026-01-10T12:00:00Z' })
  const plans = [plan('2025-12', 1000), plan('2026-02', 2800)]
  expect(calculateLayerProgress(bottom, 20000, [segmentApproved], plans, now).daysBehind).toBe(10)
  expect(calculateLayerProgress(bottom, 20000, [segmentApproved], [plan('2026-02', 2800)], now).daysBehind).toBe(0)
})

test('strip precedence retains references to old and draft RFIs without changing the displayed status', () => {
  const segments = [
    segment(1, 100, 400, 'REJECTED', 'REJECTED'),
    segment(2, 200, 350, 'RESERVED', 'INSPECTED'),
    segment(3, 250, 300, 'APPROVED', 'PARTLY_APPROVED', { approvedAt: now }),
    segment(4, 350, 450, 'RESERVED', 'DRAFT'),
  ]
  const strip = buildLayerStrip({ code: 'PKG', lengthM: 500 }, bottom, segments)
  expect(strip.segments.map(({ fromM, toM, status }) => [fromM, toM, status])).toEqual([
    [0, 100, 'NOT_STARTED'], [100, 200, 'REJECTED'], [200, 250, 'UNDER_INSPECTION'],
    [250, 300, 'APPROVED'], [300, 350, 'UNDER_INSPECTION'], [350, 400, 'REJECTED'],
    [400, 450, 'NOT_STARTED'], [450, 500, 'NOT_STARTED'],
  ])
  expect(strip.segments[3].rfis.map(({ number }) => number)).toEqual(['PKG/EMB/0001', 'PKG/EMB/0002', 'PKG/EMB/0003'])
})

test('stuck stretches subtract historical starts, ignore drafts and exact cutoffs, and exclude the top layer', () => {
  const old = '2026-01-09T20:00:00Z'
  const exactlyThirtyDays = '2026-01-10T20:00:00Z'
  const segments = new Map([
    ['emb', [
      segment(1, 0, 600, 'APPROVED', 'APPROVED', { approvedAt: old }),
      segment(2, 700, 800, 'APPROVED', 'APPROVED', { approvedAt: exactlyThirtyDays }),
    ]],
    ['sub', [
      segment(3, 100, 200, 'REJECTED', 'REJECTED', { submittedAt: now }),
      segment(4, 300, 450, 'RESERVED', 'SUBMITTED', { submittedAt: now }),
      segment(5, 450, 500, 'RESERVED', 'DRAFT'),
      segment(6, 800, 900, 'APPROVED', 'APPROVED', { approvedAt: old }),
    ]],
  ])
  const alerts = findStuckStretches([bottom, upper], segments, now)
  expect(alerts.map(({ fromM, toM, layerCode, nextLayerCode }) => [fromM, toM, layerCode, nextLayerCode]))
    .toEqual([[0, 100, 'EMB', 'SUB'], [200, 300, 'EMB', 'SUB'], [450, 600, 'EMB', 'SUB']])
})

test('overdue queries use a strict 48-hour threshold and exclude recorded inspections', () => {
  expect(overdueWhere(now)).toEqual({
    state: { in: ['SUBMITTED', 'SCHEDULED'] },
    submittedAt: { lt: new Date('2026-02-07T20:00:00Z') },
    inspectedAt: null,
  })
})
