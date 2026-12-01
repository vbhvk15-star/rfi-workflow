const { randomUUID } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { join } = require('node:path')
const { api, root, login, authorized } = require('./http.cjs')

jest.setTimeout(30_000)

let contractor
let engineer
let secondEngineer
let manager
let admin
let outsideContractor
let first
let second

beforeAll(async () => {
  admin = (await login('admin@rodic.example').expect(200)).body
  contractor = (await login('contractor@rodic.example').expect(200)).body
  engineer = (await login('engineer-one@rodic.example').expect(200)).body
  secondEngineer = (await login('engineer-two@rodic.example').expect(200)).body
  manager = (await login('manager@rodic.example').expect(200)).body
  outsideContractor = (await login('contractor-two@rodic.example').expect(200)).body
  const packages = (await authorized('get', '/packages', admin.token).expect(200)).body.items
  const firstId = packages.find(({ code }) => code === 'PKG-1').id
  const secondId = packages.find(({ code }) => code === 'PKG-2').id
  first = (await authorized('get', `/packages/${firstId}`, admin.token).expect(200)).body
  second = (await authorized('get', `/packages/${secondId}`, admin.token).expect(200)).body
})

function draft(actor, roadPackage, code, fromM, toM, description = 'Roadwork ready for inspection') {
  const layerId = roadPackage.layers.find((layer) => layer.code === code).id
  return authorized('post', '/rfis', actor.token).send({ packageId: roadPackage.id, layerId, fromM, toM, description })
}

function action(actor, revision, name, data = {}) {
  return authorized('post', `/rfis/${revision.id}/${name}`, actor.token)
    .send({ expectedVersion: revision.version, ...data })
}

function detail(actor, id) {
  return authorized('get', `/rfis/${id}`, actor.token)
}

function runFixture(command) {
  execFileSync(process.execPath, [join(__dirname, 'rollback-fixture.js'), command], {
    timeout: 10000, windowsHide: true,
  })
}

async function inspect(draftRevision) {
  const submitted = (await action(contractor, draftRevision, 'submit').expect(200)).body
  const scheduled = (await action(engineer, submitted, 'schedule', {
    scheduledFor: new Date(Date.now() + 3600000).toISOString(),
  }).expect(200)).body
  return (await action(engineer, scheduled, 'inspect', { notes: 'Compaction and line checked' }).expect(200)).body
}

test('runs the complete approval flow, recording timestamps, reservations and audit snapshots', async () => {
  const created = (await draft(contractor, first, 'EMB', 14000, 14100).expect(201)).body
  expect(created).toMatchObject({ state: 'DRAFT', version: 0, createdBy: contractor.user.id })
  expect(created.number).toMatch(/^PKG-1\/EMB\/\d{4,}$/)
  const edited = (await authorized('patch', `/rfis/${created.id}`, contractor.token)
    .send({ expectedVersion: 0, toM: 14150, description: 'Updated draft' }).expect(200)).body
  expect(edited.number).toBe(created.number)
  expect(edited.ranges[0]).toMatchObject({ fromM: 14000, toM: 14150, toLabel: '14+150', disposition: 'RESERVED' })

  const inspected = await inspect(edited)
  expect(inspected).toMatchObject({ state: 'INSPECTED', version: 4, inspectedBy: engineer.user.id })
  const decision = (await action(engineer, inspected, 'decision', { outcome: 'APPROVED' }).expect(200)).body.revision
  expect(decision).toMatchObject({ state: 'APPROVED', version: 5, decidedBy: engineer.user.id })
  expect(decision.ranges[0]).toMatchObject({ disposition: 'APPROVED', approvedAt: decision.decidedAt })
  const timestamps = [decision.createdAt, decision.submittedAt, decision.scheduledAt, decision.inspectedAt, decision.decidedAt]
  expect(timestamps).toEqual([...timestamps].sort())

  const audit = (await detail(manager, decision.id).expect(200)).body.auditHistory
  expect(audit.map(({ action: name }) => name)).toEqual([
    'RFI_CREATED', 'RFI_DRAFT_UPDATED', 'RFI_SUBMITTED', 'RFI_SCHEDULED', 'RFI_INSPECTED', 'RFI_APPROVED',
  ])
  expect(audit.at(-1)).toMatchObject({ actorId: engineer.user.id, before: { state: 'INSPECTED' }, after: { state: 'APPROVED' } })
})

test('refuses state skips, stale updates and overlapping drafts and allows adjacent ranges', async () => {
  const created = (await draft(contractor, first, 'EMB', 14300, 14400).expect(201)).body
  const skip = await action(engineer, created, 'inspect', { notes: 'Too early' }).expect(409)
  expect(skip.body).toMatchObject({ code: 'INVALID_RFI_STATE', details: { state: 'DRAFT', requiredState: 'SCHEDULED' } })
  await action(engineer, created, 'decision', { outcome: 'APPROVED' }).expect(409)
  const collision = await draft(contractor, first, 'EMB', 14350, 14450).expect(409)
  expect(collision.body).toMatchObject({ code: 'RFI_RANGE_OVERLAP', details: { conflicts: [{ revisionId: created.id, fromM: 14350, toM: 14400 }] } })
  const adjacent = (await draft(contractor, first, 'EMB', 14400, 14450).expect(201)).body
  expect(adjacent.number).not.toBe(created.number)
  await draft(contractor, first, 'EMB', 14500, 14500).expect(422)
  const submitted = (await action(contractor, created, 'submit').expect(200)).body
  const stale = await action(contractor, created, 'submit').expect(409)
  expect(stale.body).toMatchObject({ code: 'RFI_CHANGED', details: { state: 'SUBMITTED', version: submitted.version } })
  await authorized('patch', `/rfis/${created.id}`, contractor.token)
    .send({ expectedVersion: submitted.version, description: 'Late edit' }).expect(409)
})

test('preserves rejected decisions and creates one fixed-range correction that can be resubmitted', async () => {
  const draftRevision = (await draft(contractor, first, 'EMB', 14600, 14700).expect(201)).body
  const inspected = await inspect(draftRevision)
  await action(engineer, inspected, 'decision', { outcome: 'REJECTED' }).expect(400)
  const rejected = (await action(engineer, inspected, 'decision', {
    outcome: 'REJECTED', reason: 'Compaction below threshold',
  }).expect(200)).body.revision
  expect(rejected).toMatchObject({ state: 'REJECTED', rejectionReason: 'Compaction below threshold' })
  expect(rejected.ranges[0]).toMatchObject({ disposition: 'REJECTED', approvedAt: null })
  const attempts = await Promise.all([action(contractor, rejected, 'revisions'), action(contractor, rejected, 'revisions')])
  expect(attempts.map(({ status }) => status).sort()).toEqual([201, 409])
  const corrected = attempts.find(({ status }) => status === 201).body
  expect(corrected).toMatchObject({
    seriesId: rejected.seriesId, previousId: rejected.id, number: `${rejected.number}/R1`, revisionNo: 1, state: 'DRAFT',
  })
  expect(corrected.ranges[0]).toMatchObject({ fromM: 14600, toM: 14700, disposition: 'RESERVED' })
  const duplicate = attempts.find(({ status }) => status === 409)
  expect(duplicate.body).toMatchObject({ code: 'RFI_REVISION_EXISTS', details: { revisionId: corrected.id } })
  await authorized('patch', `/rfis/${corrected.id}`, contractor.token)
    .send({ expectedVersion: 0, fromM: 14601 }).expect(422)
  const edited = (await authorized('patch', `/rfis/${corrected.id}`, contractor.token)
    .send({ expectedVersion: 0, description: 'Work re-compacted' }).expect(200)).body
  await action(contractor, edited, 'submit').expect(200)
  const family = (await detail(contractor, rejected.id).expect(200)).body
  expect(family.history.map(({ state }) => state)).toEqual(['REJECTED', 'SUBMITTED'])
  expect(family.history[0]).toMatchObject({ decidedAt: rejected.decidedAt, rejectionReason: rejected.rejectionReason })
  expect(family.auditHistory.some(({ action: name }) => name === 'RFI_CORRECTION_CREATED')).toBe(true)
})

test('scopes RFI list, detail and writes to roles and live package assignments', async () => {
  const other = (await draft(outsideContractor, second, 'EMB', 100, 200).expect(201)).body
  await api.get(`${root}/rfis`).expect(401)
  await authorized('get', '/rfis', admin.token).expect(403)
  await detail(admin, other.id).expect(403)
  const hidden = await detail(contractor, other.id).expect(404)
  const missing = await detail(contractor, randomUUID()).expect(404)
  expect(hidden.body).toEqual(missing.body)
  await action(engineer, other, 'schedule', { scheduledFor: new Date().toISOString() }).expect(404)
  await draft(contractor, second, 'EMB', 200, 250).expect(404)
  await draft(manager, first, 'EMB', 14900, 15000).expect(403)
  await action(engineer, other, 'submit').expect(403)
  await action(outsideContractor, other, 'decision', { outcome: 'APPROVED' }).expect(403)
  const hiddenList = await authorized('get', '/rfis', contractor.token).query({ packageId: second.id, search: other.number }).expect(200)
  expect(hiddenList.body.pagination.total).toBe(0)
  await detail(manager, other.id).expect(200)
})

test('filters and searches numbered revisions, including by stretch and overdue status', async () => {
  const gsb = first.layers.find(({ code }) => code === 'GSB')
  const filtered = await authorized('get', '/rfis', engineer.token).query({
    packageId: first.id, layerId: gsb.id, state: 'DRAFT', search: 'pkg-1/gsb/0005/r1',
    fromM: 10500, toM: 10700, page: 1, pageSize: 1,
  }).expect(200)
  expect(filtered.body.items).toHaveLength(1)
  expect(filtered.body.items[0]).toMatchObject({ number: 'PKG-1/GSB/0005/R1', revisionNo: 1, state: 'DRAFT' })
  expect(filtered.body.pagination).toEqual({ page: 1, pageSize: 1, total: 1 })
  const overdue = await authorized('get', '/rfis', engineer.token).query({ overdue: true, search: '/wmm/' }).expect(200)
  expect(overdue.body.items.map(({ number }) => number)).toEqual(['PKG-1/WMM/0002'])
  const drafts = await authorized('get', '/rfis', engineer.token).query({ overdue: false, state: 'DRAFT', search: '/gsb/' }).expect(200)
  expect(drafts.body.items[0].overdue).toBe(false)
  await authorized('get', '/rfis', engineer.token).query({ fromM: 10500 }).expect(400)
})

async function fullApproval(revision) {
  return (await action(engineer, await inspect(revision), 'decision', { outcome: 'APPROVED' }).expect(200)).body.revision
}

function partial(revision, fromM, toM, actor = engineer) {
  return action(actor, revision, 'decision', {
    outcome: 'PARTLY_APPROVED', approvedRange: { fromM, toM }, reason: 'Remainder needs rework',
  })
}

function rangeView(ranges) {
  return ranges.map(({ fromM, toM, disposition }) => [fromM, toM, disposition])
}

function setWait(roadPackage, code, waitHours) {
  const layer = roadPackage.layers.find((entry) => entry.code === code)
  return authorized('put', `/packages/${roadPackage.id}/layers/${layer.id}/curing-rule`, admin.token).send({ waitHours })
}

test('accepts package endpoints and rejects malformed, out-of-bounds or reversed chainage', async () => {
  await draft(outsideContractor, second, 'EMB', '0+000', '0+100').expect(201)
  await draft(outsideContractor, second, 'EMB', 19999, '20+000').expect(201)
  await draft(outsideContractor, second, 'EMB', 19900, '20+001').expect(400)
  await draft(outsideContractor, second, 'EMB', -1, 20).expect(400)
  await draft(outsideContractor, second, 'EMB', 0.5, 20).expect(400)
  await draft(outsideContractor, second, 'EMB', '12+50', 13000).expect(400)
  await draft(outsideContractor, second, 'EMB', 500, 400).expect(422)
})

test('runs the exact panel gap, partial approval, correction and two-engineer approval race', async () => {
  const progress = async (code) => {
    const report = (await authorized('get', `/packages/${first.id}/progress`, manager.token).expect(200)).body
    return report.layers.find((layer) => layer.code === code)
  }
  const lower = (await authorized('get', '/rfis', manager.token).query({
    packageId: first.id, layerId: first.layers.find(({ code }) => code === 'GSB').id,
    state: 'APPROVED', fromM: 10000, toM: 11000,
  }).expect(200)).body.items
  expect(lower.flatMap(({ ranges }) => rangeView(ranges)).sort((a, b) => a[0] - b[0])).toEqual([
    [10000, 10500, 'APPROVED'], [10700, 11000, 'APPROVED'],
  ])
  expect((await progress('WMM')).approvedM).toBe(0)
  const gap = await draft(contractor, first, 'WMM', '10+000', '11+000').expect(422)
  expect(gap.body).toEqual({
    code: 'LAYER_PREREQUISITE_NOT_MET', message: 'GSB not approved on 10+500 to 10+700.',
    details: { lowerLayerCode: 'GSB', missingRanges: [{ fromM: 10500, toM: 10700 }], curingRanges: [] },
  })
  const draftRevision = (await draft(contractor, first, 'WMM', '10+000', '10+500').expect(201)).body
  const inspected = await inspect(draftRevision)
  const { revision, correctionDraft } = (await partial(inspected, '10+000', '10+300').expect(200)).body
  expect(revision).toMatchObject({ id: inspected.id, state: 'PARTLY_APPROVED', rejectionReason: 'Remainder needs rework' })
  expect(rangeView(revision.ranges)).toEqual([[10000, 10300, 'APPROVED'], [10300, 10500, 'REJECTED']])
  expect(revision.ranges[0].approvedAt).toBe(revision.decidedAt)
  expect(revision.ranges[1].approvedAt).toBeNull()
  expect(correctionDraft).toMatchObject({ number: `${revision.number}/R1`, previousId: revision.id, state: 'DRAFT' })
  const availableCorrection = (await detail(contractor, correctionDraft.id).expect(200)).body
  expect(rangeView(availableCorrection.ranges)).toEqual([[10300, 10500, 'RESERVED']])
  expect(availableCorrection.history.map(({ id, state }) => [id, state])).toEqual([
    [revision.id, 'PARTLY_APPROVED'], [correctionDraft.id, 'DRAFT'],
  ])
  await draft(contractor, first, 'WMM', 10300, 10400).expect(409)
  await draft(contractor, first, 'WMM', 10100, 10200).expect(409)
  expect(await progress('WMM')).toMatchObject({ approvedM: 300, approvedKm: 0.3 })
  const strip = (await authorized('get', `/packages/${first.id}/strip`, manager.token).expect(200)).body
  const wmmStrip = strip.layers.find(({ code }) => code === 'WMM')
  expect(wmmStrip.segments).toContainEqual(expect.objectContaining({
    fromM: 10000, toM: 10300, status: 'APPROVED', rfis: [expect.objectContaining({ id: revision.id })],
  }))
  expect(wmmStrip.segments).toContainEqual(expect.objectContaining({
    fromM: 10300, toM: 10500, status: 'REJECTED',
    rfis: expect.arrayContaining([expect.objectContaining({ id: correctionDraft.id })]),
  }))

  const eligible = await inspect((await draft(contractor, first, 'EMB', 19300, 19400).expect(201)).body)
  const embBefore = (await progress('EMB')).approvedM
  const outcomes = await Promise.all([engineer, secondEngineer].map((actor) => action(actor, eligible, 'decision', { outcome: 'APPROVED' })))
  expect(outcomes.map(({ status }) => status).sort()).toEqual([200, 409])
  expect(outcomes.find(({ status }) => status === 409).body).toMatchObject({
    code: 'RFI_CHANGED', details: { state: 'APPROVED', version: eligible.version + 1 },
  })
  const winner = outcomes.find(({ status }) => status === 200).body.revision
  const saved = (await detail(manager, eligible.id).expect(200)).body
  expect(saved.history.map(({ id }) => id)).toEqual([eligible.id])
  expect(rangeView(saved.ranges)).toEqual([[19300, 19400, 'APPROVED']])
  const approvals = saved.auditHistory.filter(({ action: name }) => name === 'RFI_APPROVED')
  expect(approvals).toEqual([expect.objectContaining({
    actorId: winner.decidedBy, occurredAt: winner.decidedAt,
    before: expect.objectContaining({ state: 'INSPECTED', version: eligible.version }),
    after: expect.objectContaining({ state: 'APPROVED', version: eligible.version + 1 }),
  })])
  expect((await progress('EMB')).approvedM - embBefore).toBe(100)
  expect(await progress('WMM')).toMatchObject({ approvedM: 300, approvedKm: 0.3 })
})

test('applies the configured 72-hour DBM curing time before BC can be requested', async () => {
  const dbm = await fullApproval((await draft(contractor, first, 'DBM', 10000, 10300).expect(201)).body)
  const bc = await draft(contractor, first, 'BC', 10000, 10300).expect(422)
  expect(bc.body.details).toEqual({
    lowerLayerCode: 'DBM', missingRanges: [],
    curingRanges: [{ fromM: 10000, toM: 10300, waitHours: 72, readyAt: new Date(Date.parse(dbm.decidedAt) + 72 * 3600000).toISOString() }],
  })
})

test('rejects direct state and actor fields before they can modify a draft or its audit history', async () => {
  const row = (await draft(contractor, first, 'EMB', 19500, 19600).expect(201)).body
  const before = (await detail(contractor, row.id).expect(200)).body
  await api.post(`${root}/rfis/${row.id}/submit`).send({ expectedVersion: row.version }).expect(401)
  await action(manager, row, 'submit').expect(403)
  await action(contractor, row, 'decision', { outcome: 'APPROVED' }).expect(403)
  await authorized('patch', `/rfis/${row.id}`, contractor.token)
    .send({ expectedVersion: row.version, description: 'Attempted edit', state: 'APPROVED' }).expect(400)
  await action(contractor, row, 'submit', { createdBy: engineer.user.id }).expect(400)
  await authorized('post', '/rfis', contractor.token).send({
    packageId: first.id, layerId: second.layers[0].id, fromM: 19600, toM: 19700, description: 'Wrong package layer',
  }).expect(404)
  expect((await detail(contractor, row.id).expect(200)).body).toEqual(before)
})

test('reports every missing stretch separately from still-curing coverage', async () => {
  const result = await draft(contractor, first, 'WMM', 9900, 11800).expect(422)
  const lower = (await authorized('get', '/rfis', contractor.token)
    .query({ search: 'PKG-1/GSB/0004', state: 'APPROVED' }).expect(200)).body.items[0]
  expect(result.body.details).toEqual({
    lowerLayerCode: 'GSB',
    missingRanges: [{ fromM: 9900, toM: 10000 }, { fromM: 10500, toM: 10700 }, { fromM: 11700, toM: 11800 }],
    curingRanges: [{
      fromM: 11500, toM: 11700, waitHours: 24, readyAt: new Date(Date.parse(lower.decidedAt) + 24 * 3600000).toISOString(),
    }],
  })
})

test('combines adjacent approvals, requires the immediate layer and preserves distinct curing times', async () => {
  const left = await fullApproval((await draft(contractor, first, 'EMB', 15000, 15200).expect(201)).body)
  const right = await fullApproval((await draft(contractor, first, 'EMB', 15200, 15400).expect(201)).body)
  const subgrade = (await draft(contractor, first, 'SUB', 15100, 15300).expect(201)).body
  const wrongLayer = await draft(contractor, first, 'GSB', 15100, 15300).expect(422)
  expect(wrongLayer.body.details).toMatchObject({
    lowerLayerCode: 'SUB', missingRanges: [{ fromM: 15100, toM: 15300 }],
  })

  await setWait(first, 'EMB', 1).expect(200)
  try {
    const blocked = await action(contractor, subgrade, 'submit').expect(422)
    expect(blocked.body.details.curingRanges).toEqual([
      { fromM: 15100, toM: 15200, waitHours: 1, readyAt: new Date(Date.parse(left.decidedAt) + 3600000).toISOString() },
      { fromM: 15200, toM: 15300, waitHours: 1, readyAt: new Date(Date.parse(right.decidedAt) + 3600000).toISOString() },
    ])
    expect((await detail(contractor, subgrade.id).expect(200)).body).toMatchObject({ state: 'DRAFT', version: subgrade.version })
  } finally {
    await setWait(first, 'EMB', 0).expect(200)
  }
  await action(contractor, subgrade, 'submit').expect(200)
})

test('honours the configured GSB wait at request time and revalidates existing drafts on submission', async () => {
  await draft(contractor, first, 'WMM', 11500, 11700).expect(422)
  await setWait(first, 'GSB', 0).expect(200)
  let accepted
  try {
    accepted = (await draft(contractor, first, 'WMM', 11500, 11700).expect(201)).body
  } finally {
    await setWait(first, 'GSB', 24).expect(200)
  }
  const refused = await action(contractor, accepted, 'submit').expect(422)
  expect(refused.body.details.curingRanges[0]).toMatchObject({ fromM: 11500, toM: 11700, waitHours: 24 })
})

test('splits an interior approval into two rejected flanks and can split the disjoint correction again', async () => {
  const inspected = await inspect((await draft(contractor, first, 'EMB', 16000, 16500).expect(201)).body)
  await partial(inspected, 15999, 16100).expect(422)
  await partial(inspected, 16000, 16500).expect(422)
  const firstDecision = (await partial(inspected, 16100, 16400).expect(200)).body
  expect(rangeView(firstDecision.revision.ranges)).toEqual([
    [16000, 16100, 'REJECTED'], [16100, 16400, 'APPROVED'], [16400, 16500, 'REJECTED'],
  ])
  expect(rangeView(firstDecision.correctionDraft.ranges)).toEqual([[16000, 16100, 'RESERVED'], [16400, 16500, 'RESERVED']])
  const correction = await inspect(firstDecision.correctionDraft)
  await partial(correction, 16050, 16425).expect(422)
  const secondDecision = (await partial(correction, 16000, 16100).expect(200)).body
  expect(secondDecision.correctionDraft.number).toBe(`${inspected.number}/R2`)
  expect(rangeView(secondDecision.correctionDraft.ranges)).toEqual([[16400, 16500, 'RESERVED']])
  const details = (await detail(contractor, inspected.id).expect(200)).body
  expect(details.history.map(({ state }) => state)).toEqual(['PARTLY_APPROVED', 'PARTLY_APPROVED', 'DRAFT'])
})

test('approves the end of an interval and reserves just the rejected start', async () => {
  const inspected = await inspect((await draft(contractor, first, 'EMB', 16500, 17000).expect(201)).body)
  const result = (await partial(inspected, 16600, 17000).expect(200)).body
  expect(rangeView(result.revision.ranges)).toEqual([[16500, 16600, 'REJECTED'], [16600, 17000, 'APPROVED']])
  expect(rangeView(result.correctionDraft.ranges)).toEqual([[16500, 16600, 'RESERVED']])
})

test('rolls back the decision, segment split, correction and parent audit when the correction audit fails', async () => {
  const inspected = await inspect((await draft(contractor, first, 'EMB', 17000, 17500).expect(201)).body)
  const before = (await detail(engineer, inspected.id).expect(200)).body
  runFixture('install')
  try {
    await partial(inspected, 17100, 17400).expect(500)
    expect((await detail(engineer, inspected.id).expect(200)).body).toEqual(before)
  } finally {
    runFixture('remove')
  }
  const success = (await partial(inspected, 17100, 17400).expect(200)).body
  expect(success.correctionDraft.revisionNo).toBe(1)
})

test('PostgreSQL independently rejects overlapping claims and audit mutations', () => {
  runFixture('verify-constraints')
})

test('allows one conflicting range reservation and then one submission at the accepted version', async () => {
  const candidates = await Promise.all([
    draft(contractor, first, 'EMB', 18000, 18200), draft(contractor, first, 'EMB', 18100, 18300),
  ])
  expect(candidates.map(({ status }) => status).sort()).toEqual([201, 409])
  expect(candidates.find(({ status }) => status === 409).body).toMatchObject({
    code: 'RFI_RANGE_OVERLAP', details: { conflicts: [expect.objectContaining({ fromM: 18100, toM: 18200 })] },
  })
  const winner = candidates.find(({ status }) => status === 201).body
  const submissions = await Promise.all([action(contractor, winner, 'submit'), action(contractor, winner, 'submit')])
  expect(submissions.map(({ status }) => status).sort()).toEqual([200, 409])
  expect(submissions.find(({ status }) => status === 409).body.code).toBe('RFI_CHANGED')
})

test('allocates distinct consecutive serials for concurrent adjacent drafts', async () => {
  const results = await Promise.all([
    draft(contractor, first, 'EMB', 18500, 18600).expect(201),
    draft(contractor, first, 'EMB', 18600, 18700).expect(201),
  ])
  const serials = results.map(({ body }) => Number(body.number.split('/').at(-1))).sort((a, b) => a - b)
  expect(serials[1]).toBe(serials[0] + 1)
})

test('commits exactly one simultaneous partial decision and one correction revision for two engineers', async () => {
  const inspected = (await authorized('get', '/rfis', engineer.token)
    .query({ search: 'PKG-1/WMM/0001', state: 'INSPECTED' }).expect(200)).body.items[0]
  const outcomes = await Promise.all([partial(inspected, 11000, 11100), partial(inspected, 11000, 11100, secondEngineer)])
  expect(outcomes.map(({ status }) => status).sort()).toEqual([200, 409])
  expect(outcomes.find(({ status }) => status === 409).body).toMatchObject({
    code: 'RFI_CHANGED', details: { state: 'PARTLY_APPROVED', version: inspected.version + 1 },
  })
  const result = (await detail(engineer, inspected.id).expect(200)).body
  expect(result.history.map(({ state }) => state)).toEqual(['PARTLY_APPROVED', 'DRAFT'])
  expect(result.auditHistory.filter(({ action: event }) => event === 'RFI_PARTLY_APPROVED')).toHaveLength(1)
  expect(result.auditHistory.filter(({ action: event }) => event === 'RFI_CORRECTION_CREATED')).toHaveLength(1)
})

test('commits one full decision when two engineers submit opposite outcomes at the same version', async () => {
  const inspected = await inspect((await draft(contractor, first, 'EMB', 19000, 19150).expect(201)).body)
  const outcomes = await Promise.all([
    action(engineer, inspected, 'decision', { outcome: 'APPROVED' }),
    action(secondEngineer, inspected, 'decision', { outcome: 'REJECTED', reason: 'Compaction needs rework' }),
  ])
  expect(outcomes.map(({ status }) => status).sort()).toEqual([200, 409])
  const winner = outcomes.find(({ status }) => status === 200).body.revision
  const loser = outcomes.find(({ status }) => status === 409).body
  expect(loser).toMatchObject({ code: 'RFI_CHANGED', details: { state: winner.state, version: winner.version } })
  const result = (await detail(engineer, inspected.id).expect(200)).body
  expect(result.state).toBe(winner.state)
  expect(result.auditHistory.filter(({ action: event }) => ['RFI_APPROVED', 'RFI_REJECTED'].includes(event))).toHaveLength(1)
})
