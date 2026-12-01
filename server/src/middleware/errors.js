export class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }
}

export function notFound(_req, _res, next) {
  next(new HttpError(404, 'NOT_FOUND', 'Route not found'))
}

export function errorHandler(error, _req, res, next) {
  if (res.headersSent) return next(error)

  if (error.type === 'entity.parse.failed') {
    error = new HttpError(400, 'INVALID_JSON', 'Request body must contain valid JSON')
  } else if (error.type === 'entity.too.large') {
    error = new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large')
  } else if (error.status === 415) {
    error = new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Unsupported request body encoding or media type')
  } else if (error.code === 'P2002') {
    error = new HttpError(409, 'DUPLICATE_VALUE', 'A record with that unique value already exists')
  }

  if (error instanceof HttpError) {
    if (error.code === 'AUTHENTICATION_REQUIRED') res.set('WWW-Authenticate', 'Bearer')
    return res.status(error.status).json({
      code: error.code,
      message: error.message,
      details: error.details,
    })
  }

  console.error('Unhandled request error', { name: error.name, code: error.code })
  return res.status(500).json({ code: 'INTERNAL_ERROR', message: 'Unexpected server error' })
}
