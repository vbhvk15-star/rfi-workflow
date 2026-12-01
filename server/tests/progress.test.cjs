const { randomUUID } = require('node:crypto')
const { authorized, login } = require('./http.cjs')

jest.setTimeout(30000)

const suffix = randomUUID().slice(0, 8)
const password = 'Progress-tests-2026!'
let admin
let manager
let engineer
let contractor
let seededManager
let roadPackage
let seededPackage

beforeAll(async () => {
  admin = (await login('admin@rodic.example').expect(200)).body
  seededManager = (await login('manager@rodic.example').expect(200)).body
  const packages = (await authorized('get', '/packages', admin.token).expect(200)).body.items
  seededPackage = packages.find(({ code }) => code === 'PKG-1')
  roadPackage = (await authorized('post', '/packages', admin.token)
    .send({ code: `MONITOR-${suffix}`, name: 'Reporting test package' }).expect(201)).body

  const createActor = async (role) => {
    const email = `progress-${role.toLowerCase()}-${suffix}@rodic.example`
    const user = (await authorized('post', '/users', admin.token).send({ email, role, name: role, password }).expect(201)).body
    await authorized('put', `/users/${user.id}/packages`, admin.token).send({ packageIds: [roadPackage.id] }).expect(200)
    return (await login(email, password).expect(200)).body
  }
  manager = await createActor('PROJECT_MANAGER')
  engineer = await createActor('ENGINEER')
  contractor = await createActor('CONTRACTOR')
})

function getReport(name, actor = manager, pkg = roadPackage) {
  return authorized('get', `/packages/${pkg.id}/${name}`, actor.token)
}

function upload(csv, expectedPlanVersion, actor = manager, pkg = roadPackage) {
  return authorized('post', `/packages/${pkg.id}/plans/import`, actor.token)
    .query({ expectedPlanVersion }).set('Content-Type', 'text/csv').send(csv)
}

function replace(month, targets, expectedPlanVersion) {
  return authorized('put', `/packages/${roadPackage.id}/plans/${month}`, manager.token).send({ targets, expectedPlanVersion })
}

function draft(fromM, toM) {
  return authorized('post', '/rfis', contractor.token).send({
    packageId: roadPackage.id, layerId: roadPackage.layers[0].id, description: 'Reporting test', fromM, toM,
  }).expect(201)
}

function action(user, revision, name, body = {}) {
  return authorized('post', `/rfis/${revision.id}/${name}`, user.token).send({ expectedVersion: revision.version, ...body }).expect(200)
}

test('reports only the approved part and links draft, rejected and pending strips to their RFIs', async () => {
  const original = (await draft(10000, 10500)).body
  const submitted = (await action(contractor, original, 'submit')).body
  const scheduled = (await action(engineer, submitted, 'schedule', { scheduledFor: new Date().toISOString() })).body
  const inspected = (await action(engineer, scheduled, 'inspect', { notes: 'Only the first 300 metres pass' })).body
  const decision = (await action(engineer, inspected, 'decision', {
    outcome: 'PARTLY_APPROVED', approvedRange: { fromM: 10000, toM: 10300 }, reason: 'Rework remaining section',
  })).body

  const pending = (await draft(10500, 10600)).body
  await action(contractor, pending, 'submit')
  const progress = (await getReport('progress', engineer).expect(200)).body
  expect(progress.layers).toHaveLength(6)
  expect(progress.layers[0]).toMatchObject({
    code: 'EMB', approvedM: 300, approvedKm: 0.3, remainingM: 19700, remainingKm: 19.7,
    completionPercent: 1.5, daysBehind: null,
  })
  const strip = (await getReport('strip').expect(200)).body
  const shown = strip.layers[0].segments
  expect(shown.map(({ fromM, toM, status }) => [fromM, toM, status])).toEqual([
    [0, 10000, 'NOT_STARTED'], [10000, 10300, 'APPROVED'], [10300, 10500, 'REJECTED'],
    [10500, 10600, 'UNDER_INSPECTION'], [10600, 20000, 'NOT_STARTED'],
  ])
  expect(shown[2].rfis.map(({ id }) => id)).toEqual([original.id, decision.correctionDraft.id])
  expect(shown[3]).toMatchObject({ layerCode: 'EMB', fromLabel: '10+500', toLabel: '10+600' })
  expect(strip.layers[1].segments).toMatchObject([{ fromM: 0, toM: 20000, status: 'NOT_STARTED', rfis: [] }])
  await action(contractor, decision.correctionDraft, 'submit')
  const after = (await getReport('strip').expect(200)).body.layers[0].segments
  expect(after[2].status).toBe('UNDER_INSPECTION')
  expect(after[2].rfis.map(({ id }) => id)).toEqual([original.id, decision.correctionDraft.id])
})

test('imports quoted CSV with BOM and CRLF, replaces named months, and leaves actual unchanged', async () => {
  const initial = (await getReport('plans').expect(200)).body
  expect(initial).toMatchObject({ planVersion: 0, months: [] })
  const csv = '\uFEFFmonth,layerCode,targetKm\r\n2026-01,"EMB","1.250"\r\n2026-01,SUB,0.600\r\n2026-02,EMB,2.000\r\n'
  const imported = (await upload(csv, 0).expect(200)).body
  expect(imported.planVersion).toBe(1)
  expect(imported.months[0].targets).toMatchObject([
    { layerCode: 'EMB', targetM: 1250, targetKm: 1.25 }, { layerCode: 'SUB', targetM: 600, targetKm: 0.6 },
  ])
  const unchanged = (await upload(csv, 1).expect(200)).body
  expect(unchanged.planVersion).toBe(1)
  const replaced = (await upload('month,layerCode,targetKm\n2026-01,EMB,1.500\n', 1).expect(200)).body
  expect(replaced.planVersion).toBe(2)
  expect(replaced.months[0].targets).toMatchObject([{ layerCode: 'EMB', targetM: 1500 }])
  const fetched = (await getReport('plans', engineer).expect(200)).body
  expect(fetched.months[1]).toMatchObject({ month: '2026-02', targets: [{ layerCode: 'EMB', targetM: 2000 }] })
  const progress = (await getReport('progress').expect(200)).body.layers[0]
  expect(progress.approvedKm).toBe(0.3)
  const planned = progress.series.find(({ date }) => date === '2026-02-28')
  expect(planned.plannedKm).toBe(3.5)
})

test('rejects malformed, duplicate, out-of-package and over-cap CSV entries atomically', async () => {
  const before = (await getReport('plans').expect(200)).body
  const { planVersion } = before
  const malformed = await upload('month,layerCode,targetKm\n2026-03,"EMB,0.4', planVersion).expect(422)
  expect(malformed.body.details.issues[0]).toHaveProperty('row')
  await upload('month,layerCode,targetKm\n2026-03,EMB,1,unused', planVersion).expect(422)
  const invalid = await upload(
    'month,layerCode,targetKm\n2026-13,EMB,1\n2026-03,ZZZ,1\n2026-03,GSB,0.0001\n2026-03,WMM,-1\n2026-03,EMB,1\n2026-03,emb,2\n', planVersion,
  ).expect(422)
  expect(invalid.body.details.issues.map(({ row }) => row)).toEqual([2, 3, 4, 5, 7])
  const aggregate = await upload('month,layerCode,targetKm\n2026-03,EMB,17\n', planVersion).expect(422)
  expect(aggregate.body.details.issues[0]).toMatchObject({ layerCode: 'EMB', totalM: 20500 })
  expect((await getReport('plans').expect(200)).body).toEqual(before)
})

test('uses plan versions to serialize concurrent edits and supports clearing a month', async () => {
  const { planVersion } = (await getReport('plans').expect(200)).body
  const attempts = await Promise.all([
    replace('2026-03', [{ layerCode: 'GSB', targetKm: 0.5 }], planVersion),
    replace('2026-03', [{ layerCode: 'GSB', targetKm: 0.75 }], planVersion),
  ])
  expect(attempts.map(({ status }) => status).sort()).toEqual([200, 409])
  expect(attempts.find(({ status }) => status === 409).body).toMatchObject({ code: 'PLAN_CHANGED', details: { planVersion: planVersion + 1 } })
  const cleared = (await replace('2026-03', [], planVersion + 1).expect(200)).body
  expect(cleared).toMatchObject({ planVersion: planVersion + 2, months: [{ month: '2026-03', targets: [] }] })
  const current = (await getReport('plans').expect(200)).body
  expect(current.months.some(({ month }) => month === '2026-03')).toBe(false)
})

test('enforces both role and package scope on plans, progress, the strip and monitoring', async () => {
  for (const route of ['progress', 'plans', 'strip', 'monitoring']) {
    await getReport(route, contractor).expect(403)
    await getReport(route, admin).expect(403)
    await getReport(route, manager, seededPackage).expect(404)
  }
  await upload('month,layerCode,targetKm\n2026-03,EMB,1', 0, engineer).expect(403)
  await upload('month,layerCode,targetKm\n2026-03,EMB,1', 0, manager, seededPackage).expect(404)
  await authorized('post', `/packages/${roadPackage.id}/plans/import`, manager.token)
    .query({ expectedPlanVersion: 0 }).send({ entries: [] }).expect(415)
})

test('monitoring returns old GSB gaps and overdue RFIs, excluding already started stretches', async () => {
  const report = (await getReport('monitoring', seededManager, seededPackage).expect(200)).body
  const gsb = report.stuckStretches.filter(({ layerCode }) => layerCode === 'GSB')
  expect(gsb).toEqual(expect.arrayContaining([expect.objectContaining({ fromM: 10700, toM: 11000, nextLayerCode: 'WMM' })]))
  expect(gsb.some(({ toM }) => toM > 11000)).toBe(false)
  expect(report.overdueRfis).toEqual(expect.arrayContaining([
    expect.objectContaining({ number: 'PKG-1/WMM/0002', state: 'SUBMITTED', waitingHours: expect.any(Number) }),
  ]))
  expect(report.overdueRfis.some(({ number }) => number === 'PKG-1/WMM/0001')).toBe(false)
})

test('dashboard exposes the appropriate data for all four roles and keeps packages scoped', async () => {
  const contractorView = (await authorized('get', '/dashboard', contractor.token).expect(200)).body
  expect(contractorView).toMatchObject({ role: 'CONTRACTOR', packages: [{ id: roadPackage.id }], countsByState: { PARTLY_APPROVED: 1 } })
  const engineerView = (await authorized('get', '/dashboard', engineer.token).expect(200)).body
  expect(engineerView).toMatchObject({ role: 'ENGINEER', packages: [{ id: roadPackage.id }], queue: { submittedCount: 2, overdueInspectionCount: 0 } })
  const managerView = (await authorized('get', '/dashboard', manager.token).expect(200)).body
  expect(managerView.packages).toHaveLength(1)
  expect(managerView.packages[0]).toMatchObject({ id: roadPackage.id, stuckStretchCount: 0 })
  expect(managerView.packages[0].layers[0]).toMatchObject({ code: 'EMB', approvedKm: 0.3, daysBehind: expect.any(Number) })
  const adminView = (await authorized('get', '/dashboard', admin.token).expect(200)).body
  expect(adminView).toMatchObject({ role: 'ADMIN', packageCount: expect.any(Number), layerCount: expect.any(Number), users: expect.any(Array) })
})
