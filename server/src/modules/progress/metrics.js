import { coveredLength, mergeIntervals } from '../../chainage.js'

const dayMs = 86400000
const istOffsetMs = 19800000

function istDay(instant) {
  return Math.floor((instant.getTime() + istOffsetMs) / dayMs)
}

function monthIndex(date) {
  return date.getUTCFullYear() * 12 + date.getUTCMonth()
}

function monthOfDay(day) {
  return monthIndex(new Date(day * dayMs))
}

function monthStart(index) {
  const date = new Date(0)
  date.setUTCFullYear(Math.floor(index / 12), index % 12, 1)
  return date.getTime() / dayMs
}

function dateLabel(day) {
  return new Date(day * dayMs).toISOString().split('T')[0]
}

function scheduleLag(plans, today, approvedM) {
  if (!plans.length) return null
  let priorM = 0
  for (const { index, targetM } of plans) {
    const start = monthStart(index)
    if (start > today) break
    const days = monthStart(index + 1) - start
    const daysThroughToday = Math.min(days, today - start + 1)
    if ((approvedM - priorM) * days < targetM * daysThroughToday) {
      const daysMet = Math.floor((approvedM - priorM) * days / targetM)
      return today - (start + daysMet - 1)
    }
    priorM += targetM
  }
  return 0
}

function chartPoints(plans, approvals, today, approvedM) {
  const currentMonth = monthOfDay(today)
  const firstApproval = approvals.length ? monthOfDay(istDay(approvals[0].approvedAt)) : Infinity
  const start = Math.min(plans[0]?.index ?? Infinity, firstApproval)
  const latest = Math.max(plans.at(-1)?.index ?? currentMonth, currentMonth)
  const targets = new Map(plans.map(({ index, targetM }) => [index, targetM]))
  const points = []
  let plannedM = 0
  let coveredM = 0
  let coverage = []
  let approvalIndex = 0
  let plannedTodayM = 0

  for (let month = start; month <= latest; month++) {
    const startDay = monthStart(month)
    const nextDay = monthStart(month + 1)
    const targetM = targets.get(month) ?? 0
    if (month === currentMonth) {
      plannedTodayM = plannedM + targetM * (today - startDay + 1) / (nextDay - startDay)
    }
    plannedM += targetM
    if (nextDay - 1 === today) continue
    let actualKm = null
    if (nextDay - 1 < today) {
      const additions = []
      const cutoff = nextDay * dayMs - istOffsetMs
      while (approvalIndex < approvals.length && approvals[approvalIndex].approvedAt.getTime() < cutoff) {
        additions.push(approvals[approvalIndex++])
      }
      if (additions.length) {
        coverage = mergeIntervals([...coverage, ...additions])
        coveredM = coverage.reduce((sum, range) => sum + range.toM - range.fromM, 0)
      }
      actualKm = coveredM / 1000
    }
    points.push({ date: dateLabel(nextDay - 1), plannedKm: plannedM / 1000, actualKm })
  }
  points.push({ date: dateLabel(today), plannedKm: plannedTodayM / 1000, actualKm: approvedM / 1000 })
  return points.sort((first, second) => first.date.localeCompare(second.date))
}

export function isApprovedSegment(segment) {
  return segment.disposition === 'APPROVED' && segment.approvedAt
    && ['APPROVED', 'PARTLY_APPROVED'].includes(segment.revision.state)
}

export function calculateLayerProgress(layer, lengthM, segments, planRows, now, includeSeries = true) {
  const approvals = segments.filter((entry) => isApprovedSegment(entry) && entry.approvedAt <= now)
    .sort((first, second) => first.approvedAt - second.approvedAt)
  const plans = planRows.map(({ month, targetM }) => ({ index: monthIndex(month), targetM }))
    .sort((first, second) => first.index - second.index)
  const approvedM = coveredLength(approvals)
  const remainingM = lengthM - approvedM
  const today = istDay(now)
  const summary = {
    ...layer,
    approvedM,
    approvedKm: approvedM / 1000,
    remainingM,
    remainingKm: remainingM / 1000,
    completionPercent: approvedM * 100 / lengthM,
    daysBehind: scheduleLag(plans, today, approvedM),
  }
  if (includeSeries) summary.series = chartPoints(plans, approvals, today, approvedM)
  return summary
}
