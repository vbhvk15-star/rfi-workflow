#!/bin/sh
set -eu

database_url() {
  DB_ROLE="$1" DB_PASSWORD="$2" node -e '
    const { DB_ROLE, DB_PASSWORD } = process.env
    process.stdout.write(`postgresql://${DB_ROLE}:${encodeURIComponent(DB_PASSWORD)}@db:5432/rodic`)
  '
}

DATABASE_URL="$(database_url rodic_app "${RODIC_DB_APP_PASSWORD:?}")"
export DATABASE_URL

case "$1" in
  setup)
    MIGRATION_DATABASE_URL="$(database_url rodic_owner "${RODIC_DB_OWNER_PASSWORD:?}")"
    export MIGRATION_DATABASE_URL
    pnpm db:migrate
    pnpm exec prisma db execute --file prisma/runtime-grants.sql
    if [ "${SEED_DEMO:-0}" = 1 ]; then
      pnpm db:seed
    fi
    ;;
  api)
    if [ -z "${JWT_SECRET:-}" ]; then
      JWT_SECRET="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64url"))')"
      export JWT_SECRET
    fi
    exec node src/server.js
    ;;
esac
