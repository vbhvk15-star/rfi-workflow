const secretField = /^(?:password|password_?hash|token|access_?token|refresh_?token|authorization|jwt_?secret)$/i

function snapshot(value) {
  if (value == null) return undefined
  return JSON.parse(JSON.stringify(value, (key, data) => secretField.test(key) ? undefined : data))
}

export function recordAudit(tx, { actorId, action, entityType, entityId, packageId, before, after, occurredAt }) {
  return tx.auditEvent.create({
    data: {
      actorId, action, entityType, entityId, packageId, occurredAt,
      before: snapshot(before),
      after: snapshot(after),
    },
  })
}
