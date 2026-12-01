import assert from 'node:assert/strict'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client.ts'

const connectionString = process.env.TEST_MIGRATION_DATABASE_URL
const url = connectionString ? new URL(connectionString) : null
if (!url || !['postgresql:', 'postgres:'].includes(url.protocol)
  || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  || !/(?:^|_)test(?:_|$)/i.test(url.pathname.slice(1))) {
  throw new Error('Set TEST_MIGRATION_DATABASE_URL to the owner URL of a disposable local database with test in its name')
}

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) })

async function verifyBlocked(sqlState, write) {
  const rollback = new Error('Unexpected write succeeded, rolling it back')
  await assert.rejects(db.$transaction(async (tx) => {
    await write(tx)
    throw rollback
  }), (error) => {
    assert.notEqual(error, rollback)
    const code = error.meta?.code ?? error.meta?.driverAdapterError?.cause?.originalCode
    assert.equal(code, sqlState)
    return true
  })
}

try {
  if (process.argv[2] === 'verify-constraints') {
    await verifyBlocked('23P01', (tx) => tx.$executeRaw`
      INSERT INTO rfi_segments (revision_id, series_id, package_id, layer_id, from_m, to_m, disposition, approved_at)
      SELECT revision_id, series_id, package_id, layer_id, from_m, to_m, disposition, approved_at
      FROM rfi_segments WHERE disposition = 'APPROVED' LIMIT 1
    `)
    await verifyBlocked('55000', (tx) => tx.$executeRaw`UPDATE audit_events SET action = action WHERE false`)
    await verifyBlocked('55000', (tx) => tx.$executeRaw`DELETE FROM audit_events WHERE false`)
    await verifyBlocked('55000', (tx) => tx.$executeRaw`TRUNCATE audit_events`)
  } else await db.$transaction(async (tx) => {
    if (process.argv[2] === 'install') {
      await tx.$executeRaw`
        CREATE FUNCTION stage5_fail_correction_audit() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF NEW.action = 'RFI_CORRECTION_CREATED' THEN
            RAISE EXCEPTION 'Stage 5 test failure on correction audit';
          END IF;
          RETURN NEW;
        END;
        $$
      `
      await tx.$executeRaw`
        CREATE TRIGGER stage5_fail_correction_audit BEFORE INSERT ON audit_events
        FOR EACH ROW EXECUTE FUNCTION stage5_fail_correction_audit()
      `
    } else if (process.argv[2] === 'remove') {
      await tx.$executeRaw`DROP TRIGGER IF EXISTS stage5_fail_correction_audit ON audit_events`
      await tx.$executeRaw`DROP FUNCTION IF EXISTS stage5_fail_correction_audit()`
    } else {
      throw new Error('Invalid rollback fixture action')
    }
  })
} finally {
  await db.$disconnect()
}
