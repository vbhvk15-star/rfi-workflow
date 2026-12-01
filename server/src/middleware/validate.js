import { z } from 'zod'
import { HttpError } from './errors.js'

const positiveInteger = z.string().regex(/^[1-9][0-9]*$/).transform(Number)
export const uuidInput = z.uuid().transform((id) => id.toLowerCase())
export const paginationQuery = z.strictObject({
  page: positiveInteger.pipe(z.int().max(1_000_000)).default(1),
  pageSize: positiveInteger.pipe(z.int().max(100)).default(25),
})

export function validate(schemas) {
  return (req, res, next) => {
    const input = {}

    for (const [source, schema] of Object.entries(schemas)) {
      const result = schema.safeParse(req[source])
      if (!result.success) {
        const issues = result.error.issues.map(({ path, message }) => ({ path, message }))
        return next(new HttpError(400, 'VALIDATION_ERROR', 'Invalid request', { source, issues }))
      }
      input[source] = result.data
    }

    res.locals.input = input
    next()
  }
}
