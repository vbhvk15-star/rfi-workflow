import '../src/env-file.js'
import { recordAudit } from '../src/audit.js'
import { defaultLayers } from '../src/modules/admin/layers.js'
import { newPasswordInput } from '../src/modules/auth/inputs.js'
import { hashPassword } from '../src/modules/auth/passwords.js'

const demoPassword = process.env.DEMO_PASSWORD
if (process.env.SEED_DEMO !== '1' || !newPasswordInput.safeParse(demoPassword).success) {
  throw new Error('Demo seeding requires SEED_DEMO=1 and a DEMO_PASSWORD between 12 and 1024 characters')
}

const { prisma } = await import('../src/db.js')
const hour = 60 * 60 * 1000
const sampleWaitHours = { GSB: 24, DBM: 72 }

const demoUsers = [
  { handle: 'admin', name: 'Demo Admin', role: 'ADMIN' },
  { handle: 'contractor', name: 'Demo Contractor', role: 'CONTRACTOR' },
  { handle: 'engineer-one', name: 'Demo Engineer One', role: 'ENGINEER' },
  { handle: 'engineer-two', name: 'Demo Engineer Two', role: 'ENGINEER' },
  { handle: 'manager', name: 'Demo Project Manager', role: 'PROJECT_MANAGER' },
  { handle: 'contractor-two', name: 'Second Package Contractor', role: 'CONTRACTOR' },
]

function monthAt(time, offset) {
  const ist = new Date(time.getTime() + 5.5 * hour)
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth() + offset, 1))
}

async function seed() {
  const result = await prisma.$transaction(async (tx) => {
    // Serialise repeat seed invocations and write the completion event in this transaction.
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(481701, 1)`
    if (await tx.auditEvent.findFirst({ where: { action: 'DEMO_SEEDED', entityType: 'Package' } })) {
      return 'Demo data already seeded'
    }
    const [{ now }] = await tx.$queryRaw`SELECT clock_timestamp() AS now`
    const hoursAgo = (count) => new Date(now.getTime() - count * hour)

    const users = {}
    for (const { handle, ...profile } of demoUsers) {
      const passwordHash = await hashPassword(demoPassword)
      users[handle] = await tx.user.create({
        data: { ...profile, email: `${handle}@rodic.example`, passwordHash },
      })
    }

    const adminId = users.admin.id
    const contractorId = users.contractor.id
    const engineerId = users['engineer-one'].id
    const managerId = users.manager.id
    const record = (entityType, entityId, after, packageId, action = 'SEED_CREATE') =>
      recordAudit(tx, { actorId: adminId, entityType, entityId, packageId, action, after })

    for (const { passwordHash: _secret, ...profile } of Object.values(users)) {
      await record('User', profile.id, profile)
    }

    async function createPackage(code, name, handles, planVersion = 0) {
      const roadPackage = await tx.package.create({ data: { code, name, planVersion } })
      const { id: packageId } = roadPackage
      await record('Package', packageId, roadPackage, packageId)

      for (const handle of handles) {
        const userId = users[handle].id
        const membership = await tx.packageMember.create({ data: { packageId, userId } })
        await record('PackageMember', `${packageId}:${userId}`, membership, packageId)
      }

      const layers = {}
      for (const [index, layerDetails] of defaultLayers.entries()) {
        const layer = await tx.packageLayer.create({ data: { ...layerDetails, packageId, position: index + 1 } })
        layers[layer.code] = layer
        await record('PackageLayer', layer.id, layer, packageId)
        if (index < defaultLayers.length - 1) {
          const waitHours = sampleWaitHours[layer.code] ?? 0
          const rule = await tx.layerCuringRule.create({ data: { supportLayerId: layer.id, waitHours } })
          await record('LayerCuringRule', layer.id, rule, packageId)
        }
      }
      return { packageId, layers }
    }

    const { packageId, layers } = await createPackage('PKG-1', 'Demo Road Package', [
      'contractor', 'engineer-one', 'engineer-two', 'manager',
    ], 1)
    await createPackage('PKG-2', 'Separate Demo Package', ['contractor-two', 'manager'])

    for (const [offset, layerTargets] of [
      [-1, { EMB: 1800, SUB: 1500, GSB: 900 }],
      [0, { EMB: 1500, SUB: 1500, GSB: 1000, WMM: 500 }],
      [1, { GSB: 1000, WMM: 900, DBM: 400, BC: 200 }],
    ]) {
      const month = monthAt(now, offset)
      for (const [code, targetM] of Object.entries(layerTargets)) {
        const layerId = layers[code].id
        const plan = await tx.monthlyPlan.create({
          data: { packageId, layerId, month, targetM, updatedBy: managerId },
        })
        await record('MonthlyPlan', `${layerId}:${month.toISOString().slice(0, 7)}`, plan, packageId)
      }
    }

    async function createRfi(code, serialNo, fromM, toM, state, age, description) {
      const layerId = layers[code].id
      const series = await tx.rfiSeries.create({ data: { packageId, layerId, serialNo } })
      await record('RfiSeries', series.id, series, packageId)
      const workflow = {
        submittedAt: hoursAgo(age + 3),
        scheduledAt: hoursAgo(age + 2),
        scheduledFor: hoursAgo(age + 1),
        scheduledBy: engineerId,
        inspectedAt: hoursAgo(age + 1),
        inspectedBy: engineerId,
        inspectionNotes: 'Demonstration inspection',
        decidedAt: hoursAgo(age),
        decidedBy: engineerId,
      }
      if (state === 'SUBMITTED') {
        for (const key of Object.keys(workflow)) {
          if (key !== 'submittedAt') delete workflow[key]
        }
      } else if (state === 'INSPECTED') {
        delete workflow.decidedAt
        delete workflow.decidedBy
      } else if (state === 'REJECTED') {
        workflow.rejectionReason = 'Compaction requires correction'
      }
      const revision = await addRevision(series, 0, state, description, {
        ...workflow,
        createdAt: hoursAgo(age + 4),
        updatedAt: hoursAgo(state === 'SUBMITTED' ? age + 3 : state === 'INSPECTED' ? age + 1 : age),
      }, fromM, toM)
      return { series, revision }
    }

    async function addRevision(series, revisionNo, state, description, workflow, fromM, toM) {
      const revision = await tx.rfiRevision.create({
        data: { seriesId: series.id, revisionNo, state, description, createdBy: contractorId, ...workflow },
      })
      await record('RfiRevision', revision.id, revision, packageId)
      const disposition = ['APPROVED', 'REJECTED'].includes(state) ? state : 'RESERVED'
      const segment = await tx.rfiSegment.create({
        data: {
          revisionId: revision.id, seriesId: series.id, packageId, layerId: series.layerId, fromM, toM, disposition,
          approvedAt: state === 'APPROVED' ? revision.decidedAt : null,
        },
      })
      await record('RfiSegment', segment.id, segment, packageId)
      return revision
    }

    await createRfi('EMB', 1, 10000, 11700, 'APPROVED', 1080, 'Supporting embankment approval')
    await createRfi('SUB', 1, 10000, 11700, 'APPROVED', 1056, 'Supporting subgrade approval')
    await createRfi('GSB', 1, 10000, 10500, 'APPROVED', 984, 'First cured GSB stretch for the panel')
    await createRfi('GSB', 2, 10700, 11000, 'APPROVED', 960, 'Second cured GSB stretch for the panel')
    await createRfi('GSB', 3, 11000, 11500, 'APPROVED', 936, 'Cured GSB for inspection examples')
    await createRfi('GSB', 4, 11500, 11700, 'APPROVED', 6, 'Recently approved GSB still curing')

    const rejected = await createRfi('GSB', 5, 10500, 10700, 'REJECTED', 48, 'GSB gap requiring correction')
    await addRevision(rejected.series, 1, 'DRAFT', 'Correction for rejected GSB', {
      previousId: rejected.revision.id,
    }, 10500, 10700)

    await createRfi('WMM', 1, 11000, 11300, 'INSPECTED', 12, 'Ready for the concurrent decision demonstration')
    await createRfi('WMM', 2, 11300, 11500, 'SUBMITTED', 52, 'Waiting for inspection over 48 hours')

    await record('Package', packageId, { fixture: 'assignment-4-variant-a' }, packageId, 'DEMO_SEEDED')
    return 'Demo data seeded'
  }, { timeout: 30000 })

  console.log(result)
}

try {
  await seed()
} finally {
  await prisma.$disconnect()
}
