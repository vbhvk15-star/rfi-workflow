import { Router } from 'express'
import { z } from 'zod'
import { RfiState } from '../../../generated/prisma/enums.ts'
import { parseChainage } from '../../chainage.js'
import { paginationQuery, uuidInput, validate } from '../../middleware/validate.js'
import { requireRole } from '../auth/authorization.js'
import { getRfi, listRfis } from './queries.js'
import { advanceRfi, createRfi, editRfi, reviseRfi } from './workflow.js'

const idParams = z.strictObject({ id: uuidInput })
const chainage = z.preprocess(
  (value) => typeof value === 'string' ? parseChainage(value) : value,
  z.int().min(0).max(20000),
)
const queryChainage = z.preprocess(
  (value) => typeof value === 'string' && /^\d{1,5}$/.test(value) ? Number(value) : value,
  chainage,
)
const expectedVersion = z.int().min(0).max(2_147_483_647)
const text = z.string().trim().min(1).max(4000)
const range = z.strictObject({ fromM: chainage, toM: chainage })
const versionBody = z.strictObject({ expectedVersion })
const createBody = range.extend({ packageId: uuidInput, layerId: uuidInput, description: text })
const editBody = range.partial().extend({ expectedVersion, description: text.optional() })
  .refine(({ fromM, toM, description }) => fromM !== undefined || toM !== undefined || description !== undefined,
    'Provide a description or a range change')
const scheduleBody = versionBody.extend({ scheduledFor: z.iso.datetime({ offset: true }).transform((value) => new Date(value)) })
const inspectBody = versionBody.extend({ notes: text })
const decisionBody = z.discriminatedUnion('outcome', [
  versionBody.extend({ outcome: z.literal('APPROVED') }),
  versionBody.extend({ outcome: z.literal('REJECTED'), reason: text }),
  versionBody.extend({ outcome: z.literal('PARTLY_APPROVED'), approvedRange: range, reason: text }),
])
const listQuery = paginationQuery.extend({
  packageId: uuidInput.optional(),
  layerId: uuidInput.optional(),
  state: z.enum(RfiState).optional(),
  search: z.string().trim().min(1).max(120).optional(),
  fromM: queryChainage.optional(),
  toM: queryChainage.optional(),
  overdue: z.enum(['true', 'false']).transform((value) => value === 'true').optional(),
  needsCorrection: z.literal('true').optional(),
  sort: z.literal('inspection').optional(),
}).refine(({ fromM, toM }) => (fromM === undefined && toM === undefined)
  || (fromM !== undefined && toM !== undefined && fromM < toM), 'Provide both bounds in ascending order')

export function rfisRouter(prisma, authenticate) {
  const router = Router()
  const contractor = requireRole('CONTRACTOR')
  const engineer = requireRole('ENGINEER')
  const reader = requireRole('CONTRACTOR', 'ENGINEER', 'PROJECT_MANAGER')
  router.use(authenticate)

  router.get('/', reader, validate({ query: listQuery }), async (_req, res) => {
    res.json(await listRfis(prisma, res.locals.actor, res.locals.input.query))
  })
  router.get('/:id', reader, validate({ params: idParams }), async (_req, res) => {
    res.json(await getRfi(prisma, res.locals.actor, res.locals.input.params.id))
  })
  router.post('/', contractor, validate({ body: createBody }), async (_req, res) => {
    res.status(201).json(await createRfi(prisma, res.locals.actor, res.locals.input.body))
  })
  router.patch('/:id', contractor, validate({ params: idParams, body: editBody }), async (_req, res) => {
    const { actor, input } = res.locals
    res.json(await editRfi(prisma, actor, input.params.id, input.body))
  })
  router.post('/:id/revisions', contractor, validate({ params: idParams, body: versionBody }), async (_req, res) => {
    const { actor, input } = res.locals
    res.status(201).json(await reviseRfi(prisma, actor, input.params.id, input.body))
  })

  for (const { path, action, role, body } of [
    { path: 'submit', action: 'submit', role: contractor, body: versionBody },
    { path: 'schedule', action: 'schedule', role: engineer, body: scheduleBody },
    { path: 'inspect', action: 'inspect', role: engineer, body: inspectBody },
    { path: 'decision', action: 'decide', role: engineer, body: decisionBody },
  ]) {
    router.post(`/:id/${path}`, role, validate({ params: idParams, body }), async (_req, res) => {
      const { actor, input } = res.locals
      res.json(await advanceRfi(prisma, actor, input.params.id, action, input.body))
    })
  }
  return router
}
