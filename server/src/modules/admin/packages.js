import { Router } from 'express'
import { z } from 'zod'
import { recordAudit } from '../../audit.js'
import { lockPackages } from '../../locks.js'
import { HttpError } from '../../middleware/errors.js'
import { paginationQuery, uuidInput, validate } from '../../middleware/validate.js'
import { packageScope, requireRole } from '../auth/authorization.js'
import { defaultLayers } from './layers.js'
import { adminWrite } from './transaction.js'

const idParams = z.strictObject({ id: uuidInput })
const layerParams = idParams.extend({ layerId: uuidInput })
const displayName = z.string().trim().min(1).max(120)
const packageBody = z.strictObject({
  code: z.string().trim().toUpperCase().pipe(z.string().regex(/^[A-Z0-9][A-Z0-9-]{0,31}$/)),
  name: displayName,
})
const layerOrderBody = z.strictObject({
  layers: z.array(z.strictObject({
    code: z.enum(defaultLayers.map(({ code }) => code)),
    name: displayName,
  })).length(defaultLayers.length)
    .refine((layers) => new Set(layers.map(({ code }) => code)).size === layers.length, 'Each layer code must appear once'),
})
const curingBody = z.strictObject({ waitHours: z.int().min(0).max(2_147_483_647) })
const layersInclude = {
  layers: { orderBy: { position: 'asc' }, include: { curingRule: { select: { waitHours: true } } } },
}

function packageDetails(roadPackage) {
  return {
    ...roadPackage,
    layers: roadPackage.layers.map(({ id, code, name, position, curingRule }) => ({
      id, code, name, position, waitHours: curingRule?.waitHours ?? null,
    })),
  }
}

async function findPackage(db, id, scope = {}) {
  const roadPackage = await db.package.findFirst({ where: { id, ...scope }, include: layersInclude })
  if (!roadPackage) throw new HttpError(404, 'NOT_FOUND', 'Package not found')
  return packageDetails(roadPackage)
}

async function packageWrite(prisma, actor, id, work) {
  return adminWrite(prisma, actor, async (tx) => {
    await lockPackages(tx, [id])
    return work(tx, await findPackage(tx, id))
  })
}

async function hasConstructionHistory(tx, roadPackage) {
  if (roadPackage.planVersion > 0) return true
  const existingRfi = await tx.rfiSeries.findFirst({ where: { packageId: roadPackage.id }, select: { id: true } })
  if (existingRfi) return true
  const existingPlan = await tx.monthlyPlan.findFirst({
    where: { packageId: roadPackage.id }, select: { layerId: true },
  })
  return existingPlan !== null
}

export function packagesRouter(prisma, authenticate) {
  const router = Router()
  const adminOnly = requireRole('ADMIN')
  router.use(authenticate)

  router.get('/', validate({ query: paginationQuery }), async (_req, res) => {
    const { actor, input } = res.locals
    const { page, pageSize } = input.query
    const where = packageScope(actor)
    const [total, items] = await prisma.$transaction([
      prisma.package.count({ where }),
      prisma.package.findMany({ where, orderBy: { code: 'asc' }, skip: (page - 1) * pageSize, take: pageSize }),
    ], { isolationLevel: 'RepeatableRead' })
    res.json({ items, pagination: { page, pageSize, total } })
  })

  router.get('/:id', validate({ params: idParams }), async (_req, res) => {
    const { actor, input } = res.locals
    res.json(await findPackage(prisma, input.params.id, packageScope(actor)))
  })

  router.post('/', adminOnly, validate({ body: packageBody }), async (_req, res) => {
    const { actor, input } = res.locals
    const created = await adminWrite(prisma, actor, async (tx) => {
      const roadPackage = await tx.package.create({
        data: {
          ...input.body,
          layers: {
            create: defaultLayers.map((layer, index) => ({
              ...layer,
              position: index + 1,
              curingRule: index < defaultLayers.length - 1 ? { create: { waitHours: 0 } } : undefined,
            })),
          },
        },
        include: layersInclude,
      })
      const after = packageDetails(roadPackage)
      await recordAudit(tx, {
        actorId: actor.id, action: 'PACKAGE_CREATED', entityType: 'Package',
        entityId: after.id, packageId: after.id, after,
      })
      return after
    })
    res.status(201).json(created)
  })

  router.patch('/:id', adminOnly, validate({ params: idParams, body: packageBody.pick({ name: true }) }), async (_req, res) => {
    const { actor, input } = res.locals
    const { id } = input.params
    const { name } = input.body
    const updated = await packageWrite(prisma, actor, id, async (tx, previous) => {
      if (previous.name === name) return previous
      await tx.package.update({ where: { id }, data: { name } })
      await recordAudit(tx, {
        actorId: actor.id, action: 'PACKAGE_RENAMED', entityType: 'Package', entityId: id, packageId: id,
        before: { name: previous.name }, after: { name },
      })
      return { ...previous, name }
    })
    res.json(updated)
  })

  router.put('/:id/layers', adminOnly, validate({ params: idParams, body: layerOrderBody }), async (_req, res) => {
    const { actor, input } = res.locals
    const { id } = input.params
    const { layers } = input.body
    const updated = await packageWrite(prisma, actor, id, async (tx, previous) => {
      if (previous.layers.length === layers.length && previous.layers.every(
        (layer, index) => layer.position === index + 1 && layer.code === layers[index].code && layer.name === layers[index].name,
      )) return previous
      if (await hasConstructionHistory(tx, previous)) {
        throw new HttpError(409, 'LAYER_CONFIGURATION_LOCKED', 'Layer configuration is fixed after RFI or plan history exists')
      }

      // Move the old sequence out of the way before assigning the final unique positions.
      const offset = Math.max(previous.layers.at(-1)?.position ?? 0, layers.length)
      await tx.packageLayer.updateMany({ where: { packageId: id }, data: { position: { increment: offset } } })
      for (const [index, layer] of layers.entries()) {
        const configured = await tx.packageLayer.upsert({
          where: { packageId_code: { packageId: id, code: layer.code } },
          create: { ...layer, packageId: id, position: index + 1 },
          update: { name: layer.name, position: index + 1 },
        })
        if (index === layers.length - 1) {
          await tx.layerCuringRule.deleteMany({ where: { supportLayerId: configured.id } })
        } else {
          await tx.layerCuringRule.upsert({
            where: { supportLayerId: configured.id },
            create: { supportLayerId: configured.id, waitHours: 0 },
            update: {},
          })
        }
      }
      const after = await findPackage(tx, id)
      await recordAudit(tx, {
        actorId: actor.id, action: 'PACKAGE_LAYERS_UPDATED', entityType: 'Package', entityId: id, packageId: id,
        before: { layers: previous.layers }, after: { layers: after.layers },
      })
      return after
    })
    res.json(updated)
  })

  router.put('/:id/layers/:layerId/curing-rule', adminOnly, validate({ params: layerParams, body: curingBody }), async (_req, res) => {
    const { actor, input } = res.locals
    const { id, layerId } = input.params
    const { waitHours } = input.body
    const rule = await packageWrite(prisma, actor, id, async (tx, roadPackage) => {
      const previous = roadPackage.layers.find((layer) => layer.id === layerId)
      if (!previous) throw new HttpError(404, 'NOT_FOUND', 'Layer not found in this package')
      if (previous.position === roadPackage.layers.at(-1).position) {
        throw new HttpError(422, 'LAYER_HAS_NO_SUCCESSOR', 'Only a layer that supports a higher layer has a curing rule')
      }
      if (previous.waitHours === waitHours) return { supportLayerId: layerId, waitHours }
      const after = await tx.layerCuringRule.upsert({
        where: { supportLayerId: layerId },
        create: { supportLayerId: layerId, waitHours },
        update: { waitHours },
      })
      await recordAudit(tx, {
        actorId: actor.id, action: 'CURING_RULE_UPDATED', entityType: 'LayerCuringRule', entityId: layerId, packageId: id,
        before: previous.waitHours === null ? undefined : { supportLayerId: layerId, waitHours: previous.waitHours },
        after,
      })
      return after
    })
    res.json(rule)
  })

  return router
}
