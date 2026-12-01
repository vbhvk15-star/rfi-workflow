export function parseChainage(label) {
  const match = typeof label === 'string' && /^(\d+)\+(\d{3})$/.exec(label.trim())
  if (!match) return null
  const metres = Number(match[1]) * 1000 + Number(match[2])
  return Number.isSafeInteger(metres) ? metres : null
}

export function formatChainage(metres) {
  if (!Number.isSafeInteger(metres) || metres < 0) throw new RangeError('Chainage must be a nonnegative integer')
  return `${Math.floor(metres / 1000)}+${String(metres % 1000).padStart(3, '0')}`
}

export function isValidInterval({ fromM, toM }, lengthM = Number.MAX_SAFE_INTEGER) {
  return Number.isSafeInteger(fromM) && Number.isSafeInteger(toM)
    && fromM >= 0 && fromM < toM && toM <= lengthM
}

export function intersection(first, second) {
  const fromM = Math.max(first.fromM, second.fromM)
  const toM = Math.min(first.toM, second.toM)
  return fromM < toM ? { fromM, toM } : null
}

export function overlaps(first, second) {
  return intersection(first, second) !== null
}

export function mergeIntervals(intervals) {
  const sorted = intervals.map(({ fromM, toM }) => ({ fromM, toM }))
    .sort((first, second) => first.fromM - second.fromM || first.toM - second.toM)
  const merged = []
  for (const interval of sorted) {
    if (!isValidInterval(interval)) throw new RangeError('Invalid chainage interval')
    const last = merged.at(-1)
    if (last && interval.fromM <= last.toM) last.toM = Math.max(last.toM, interval.toM)
    else merged.push(interval)
  }
  return merged
}

export function uncoveredRanges(target, coverage) {
  if (!isValidInterval(target)) throw new RangeError('Invalid target interval')
  const gaps = []
  let cursor = target.fromM
  for (const range of mergeIntervals(coverage)) {
    const overlap = intersection(target, range)
    if (!overlap) continue
    if (cursor < overlap.fromM) gaps.push({ fromM: cursor, toM: overlap.fromM })
    cursor = overlap.toM
  }
  if (cursor < target.toM) gaps.push({ fromM: cursor, toM: target.toM })
  return gaps
}

export function coveredLength(intervals) {
  return mergeIntervals(intervals).reduce((total, { fromM, toM }) => total + toM - fromM, 0)
}

export function splitInterval(source, middle) {
  if (!isValidInterval(source) || !isValidInterval(middle)
    || middle.fromM < source.fromM || middle.toM > source.toM) {
    throw new RangeError('The split range must lie inside the source interval')
  }
  return [
    { fromM: source.fromM, toM: middle.fromM },
    { fromM: middle.toM, toM: source.toM },
  ].filter((range) => range.fromM < range.toM)
}
