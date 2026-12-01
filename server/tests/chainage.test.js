import {
  coveredLength, formatChainage, intersection, isValidInterval, mergeIntervals,
  overlaps, parseChainage, splitInterval, uncoveredRanges,
} from '../src/chainage.js'
import { assertAcceptance } from '../src/modules/rfis/acceptance.js'

const span = (fromM, toM) => ({ fromM, toM })

test('converts between chainage labels and integer metres', () => {
  expect(parseChainage('12+500')).toBe(12500)
  expect(parseChainage(' 0+001 ')).toBe(1)
  expect(formatChainage(0)).toBe('0+000')
  expect(formatChainage(20000)).toBe('20+000')
  expect(formatChainage(parseChainage('12+500'))).toBe('12+500')
  for (const malformed of ['12+50', '12+1000', '-1+200', '12.5', '9007199254740991+999', '']) {
    expect(parseChainage(malformed)).toBeNull()
  }
  expect(() => formatChainage(1.5)).toThrow(RangeError)
})

test('requires positive extent inside package boundaries and integer endpoints', () => {
  expect(isValidInterval(span(0, 20000), 20000)).toBe(true)
  for (const invalid of [span(-1, 20), span(0, 20001), span(5, 5), span(5, 1), span(0.5, 20)]) {
    expect(isValidInterval(invalid, 20000)).toBe(false)
  }
})

test('handles adjacent stretches without overlap and merges touching or overlapping coverage once', () => {
  const coverage = [span(160, 220), span(100, 150), span(145, 160), span(260, 290), span(100, 190)]
  expect(overlaps(span(100, 160), span(160, 220))).toBe(false)
  expect(overlaps(span(100, 161), span(160, 220))).toBe(true)
  expect(intersection(span(100, 161), span(160, 220))).toEqual(span(160, 161))
  expect(mergeIntervals(coverage)).toEqual([span(100, 220), span(260, 290)])
  expect(coverage[0]).toEqual(span(160, 220))
  expect(coveredLength(coverage)).toBe(150)
  expect(coveredLength([])).toBe(0)
})

test('finds every gap and clips coverage extending beyond the required interval', () => {
  expect(uncoveredRanges(span(100, 300), [span(0, 110), span(120, 180), span(190, 280)]))
    .toEqual([span(110, 120), span(180, 190), span(280, 300)])
  expect(uncoveredRanges(span(100, 300), [span(0, 200), span(200, 500)])).toEqual([])
  expect(uncoveredRanges(span(100, 300), [])).toEqual([span(100, 300)])
})

test('splits beginning, middle and end with no empty pieces', () => {
  const source = span(100, 300)
  expect(splitInterval(source, span(100, 200))).toEqual([span(200, 300)])
  expect(splitInterval(source, span(120, 200))).toEqual([span(100, 120), span(200, 300)])
  expect(splitInterval(source, span(120, 300))).toEqual([span(100, 120)])
  expect(splitInterval(source, source)).toEqual([])
  expect(() => splitInterval(source, span(80, 200))).toThrow(RangeError)
})

test('merges adjacent curing fragments with the same eligibility time and accepts at that exact instant', async () => {
  const approvedAt = new Date('2026-01-01T08:00:00.000Z')
  const readyAt = new Date('2026-01-02T08:00:00.000Z')
  const approvals = [span(10000, 10100), span(10100, 10200)].map((range) => ({ ...range, approvedAt }))
  const tx = {
    packageLayer: { findUnique: async () => ({ id: 'lower', code: 'GSB', curingRule: { waitHours: 24 } }) },
    rfiSegment: { findMany: async ({ where }) => where.disposition === 'APPROVED' ? approvals : [] },
  }
  const request = { roadPackage: { id: 'package', lengthM: 20000 }, layer: { id: 'upper', position: 4 }, ranges: [span(10000, 10200)] }
  await expect(assertAcceptance(tx, { ...request, now: new Date(readyAt.getTime() - 1) })).rejects.toMatchObject({
    details: { missingRanges: [], curingRanges: [{ fromM: 10000, toM: 10200, waitHours: 24, readyAt: readyAt.toISOString() }] },
  })
  await expect(assertAcceptance(tx, { ...request, now: readyAt })).resolves.toBeUndefined()
})
