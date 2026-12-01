import express, { Router } from 'express'
import { z } from 'zod'
import { HttpError } from '../../middleware/errors.js'
import { uuidInput, validate } from '../../middleware/validate.js'
import { requireRole } from '../auth/authorization.js'
import { getDashboard } from './dashboard.js'
import { findPackage, groupBy, loadOverdue, loadPlans, loadSegments, readSnapshot } from './data.js'
import { calculateLayerProgress } from './metrics.js'
import { buildLayerStrip, findStuckStretches, overdueView } from './monitoring.js'
import { getPlans, monthPattern, parsePlanCsv, replacePlan } from './plans.js'

const packageParams = z.strictObject({ id: uuidInput })
const planParams = packageParams.extend({ month: z.string().regex(monthPattern) })
const version = z.int().min(0).max(2_147_483_647)
const csvQuery = z.strictObject({ expectedPlanVersion: z.string().regex(/^\d+$/).transform(Number).pipe(version) })
const planBody = z.strictObject({
  expectedPlanVersion: version,
  targets: z.array(z.strictObject({ layerCode: z.string(), targetKm: z.union([z.string(), z.number()]) })),
})
const emptyQuery = z.strictObject({})

function scopedRead(prisma, report) {
  return async (_req, res) => {
    const { actor, input } = res.locals
    const result = await readSnapshot(prisma, async (tx, now) => {
      const roadPackage = await findPackage(tx, actor, input.params.id)
      return report(tx, roadPackage, now)
    })
    res.json(result)
  }
}

export function progressRouter(prisma) {
  const router = Router({ mergeParams: true })
  const reader = requireRole('ENGINEER', 'PROJECT_MANAGER')
  const manager = requireRole('PROJECT_MANAGER')
  const scope = validate({ params: packageParams, query: emptyQuery })

  router.get('/progress', reader, scope, scopedRead(prisma, async (tx, roadPackage, now) => {
    const { id, lengthM, layers } = roadPackage
    const approved = groupBy(await loadSegments(tx, [id], true), 'layerId')
    const plans = groupBy(await loadPlans(tx, [id]), 'layerId')
    return {
      packageId: id, lengthM, asOf: now,
      layers: layers.map((layer) => calculateLayerProgress(
        layer, lengthM, approved.get(layer.id) ?? [], plans.get(layer.id) ?? [], now,
      )),
    }
  }))

  router.get('/strip', reader, scope, scopedRead(prisma, async (tx, roadPackage, now) => {
    const segments = groupBy(await loadSegments(tx, [roadPackage.id]), 'layerId')
    return {
      packageId: roadPackage.id, lengthM: roadPackage.lengthM, asOf: now,
      layers: roadPackage.layers.map((layer) => buildLayerStrip(roadPackage, layer, segments.get(layer.id) ?? [])),
    }
  }))

  router.get('/monitoring', reader, scope, scopedRead(prisma, async (tx, roadPackage, now) => {
    const segments = groupBy(await loadSegments(tx, [roadPackage.id]), 'layerId')
    const overdue = await loadOverdue(tx, [roadPackage.id], now)
    return {
      packageId: roadPackage.id, asOf: now,
      stuckStretches: findStuckStretches(roadPackage.layers, segments, now),
      overdueRfis: overdue.map((revision) => overdueView(revision, roadPackage, now)),
    }
  }))

  router.get('/plans', reader, scope, scopedRead(prisma, getPlans))
  router.put('/plans/:month', manager, validate({ params: planParams, query: emptyQuery, body: planBody }), async (_req, res) => {
    const { actor, input } = res.locals
    const { id, month } = input.params
    const { expectedPlanVersion, targets } = input.body
    const entries = targets.map((target, index) => ({ ...target, month, row: index + 1 }))
    res.json(await replacePlan(prisma, actor, id, expectedPlanVersion, entries, [month]))
  })
  router.post('/plans/import', manager, validate({ params: packageParams, query: csvQuery }),
    express.text({ type: 'text/csv', limit: '64kb' }), async (req, res) => {
      if (!req.is('text/csv')) throw new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Upload a text/csv body')
      const { actor, input } = res.locals
      const entries = parsePlanCsv(req.body ?? '')
      res.json(await replacePlan(prisma, actor, input.params.id, input.query.expectedPlanVersion, entries))
    })
  return router
}

export function dashboardRouter(prisma, authenticate) {
  const router = Router()
  router.get('/', authenticate, validate({ query: emptyQuery }), async (_req, res) => {
    res.json(await getDashboard(prisma, res.locals.actor))
  })
  return router
}
