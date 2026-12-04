# Rodic RFI

Rodic Assignment 4 tracks roadwork inspections and layer-wise construction progress. Engineers' approved chainage ranges determine actual kilometres. Project managers compare those approvals with monthly plans and identify work waiting for the next layer or an inspection. The assigned variant is **A, Curing time**.

## Run the demo

With Docker Engine and Docker Compose installed and running, start from the repository root.

```sh
docker compose up
```

Open [the application](http://127.0.0.1:8080) after the API is healthy. The first run builds both images, waits for PostgreSQL, applies the schema, grants runtime database access, and loads the demo data. Only the web service is published, on localhost. The [API health check](http://127.0.0.1:8080/api/v1/health) also verifies database connectivity.

Stop the stack with `docker compose down`. The PostgreSQL volume preserves your work. After source changes, use `docker compose up --build`. To repeat the panel scenario without affecting an existing demo, use a new Compose project and port, for example `RODIC_WEB_PORT=8081 docker compose -p rodic-panel up --build` in a POSIX shell. In PowerShell, set `$env:RODIC_WEB_PORT = '8081'` first, then run the Compose command.

### Environment

Compose starts the local demo with built-in defaults. To customize it, add the settings you want to the `.env` file in the repository root. `RODIC_WEB_PORT` sets the published web port. `RODIC_DB_OWNER_PASSWORD` and `RODIC_DB_APP_PASSWORD` set the bundled database passwords. `RODIC_DEMO_PASSWORD` sets the initial login password for seeded users. Set `RODIC_SEED_DEMO=0` to skip seeding. Choose database passwords before creating a volume. Existing database and account passwords are managed separately after initialization.

Set `JWT_SECRET` to a base64url-encoded key of at least 32 random bytes if sessions should survive API restarts. The demo otherwise generates a fresh signing key on API startup. The API uses the limited `rodic_app` role. The migration job gets the database owner credentials and uses the runtime role for the seed. Keep local `.env` files and real credentials out of Git.

## Stack and architecture

| Component | Choice and rationale |
| --- | --- |
| Web | React and Vite with Tailwind CSS and DaisyUI for a responsive interface across all four roles. Recharts renders the cumulative trend and SVG gives precise, clickable chainage segments. |
| API | Node.js and Express keep validation, authentication and the workflow in one modular application. Zod validates request data. JWT authentication combines role checks with current database package assignments. |
| Data | PostgreSQL protects range and foreign-key constraints and provides transactions and locks. Prisma maps the application models and manages SQL migrations. |
| Verification and delivery | Jest and Supertest exercise rules and HTTP behavior. Docker Compose builds and orders PostgreSQL, migration/seed, Express and Nginx. |

```mermaid
flowchart LR
    Browser["Browser · React SPA"] --> Web["Nginx · static assets and API proxy"]
    Web -->|"/api/v1"| API["Express · auth, admin, RFIs, reporting"]
    API -->|"Prisma · runtime role"| DB[(PostgreSQL)]
    Setup["One-shot setup"] -->|"Migrate, grant, seed"| DB
    Setup -. "must succeed before startup" .-> API
```

### Database model

```mermaid
erDiagram
    USER ||--o{ PACKAGE_MEMBER : receives
    PACKAGE ||--o{ PACKAGE_MEMBER : grants
    PACKAGE ||--|{ PACKAGE_LAYER : configures
    PACKAGE_LAYER ||--o| LAYER_CURING_RULE : defines
    PACKAGE_LAYER ||--o{ RFI_SERIES : numbers
    RFI_SERIES ||--|{ RFI_REVISION : preserves
    RFI_REVISION ||--|{ RFI_SEGMENT : covers
    RFI_REVISION o|--o| RFI_REVISION : precedes
    PACKAGE_LAYER ||--o{ MONTHLY_PLAN : targets
    USER ||--o{ AUDIT_EVENT : acts
    PACKAGE o|--o{ AUDIT_EVENT : scopes
```

`User` holds one role. Package membership limits access. A package layer has one sequence position and at most one curing rule for the transition above it. An RFI series holds a stable package/layer number. Revisions preserve decisions and predecessors, and their segments record reserved, approved, or rejected intervals. Monthly targets use a package/layer/month key. The audit table records actor, time, action and before/after snapshots. Actual progress is derived from approved segments. See the [Prisma schema](server/prisma/schema.prisma) and [system design](SYSTEM_DESIGN.md) for details.

## Development setup

Use Node.js 24+, pnpm 11.25 and PostgreSQL 17 or newer with the `btree_gist` extension available. Run the commands from the repository root. If your `.env` already points to a migrated database, such as a configured Supabase project, use its saved settings and start the API and frontend from steps 4 and 5. The Compose demo uses the bundled database.

1. Create the local roles and database. These example passwords are for disposable local use.

   ```sql
   CREATE ROLE rodic_owner LOGIN PASSWORD 'rodic_owner_local';
   CREATE ROLE rodic_app LOGIN PASSWORD 'rodic_app_local';
   CREATE DATABASE rodic OWNER rodic_owner;
   ```

2. Create `.env` in the repository root with the settings below. Use `DATABASE_URL` for the API and seed and `MIGRATION_DATABASE_URL` for migrations. Shell environment variables take precedence.

   ```dotenv
   HOST=127.0.0.1
   PORT=3000
   DATABASE_URL=postgresql://rodic_app:rodic_app_local@127.0.0.1:5432/rodic
   MIGRATION_DATABASE_URL=postgresql://rodic_owner:rodic_owner_local@127.0.0.1:5432/rodic
   JWT_SECRET=
   ```

   Use the first command below to generate `JWT_SECRET`. Save its output in `.env` before starting the API.

   ```sh
   node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
   pnpm install --frozen-lockfile
   pnpm --filter @rodic/server db:validate
   pnpm --filter @rodic/server db:generate
   pnpm --filter @rodic/server db:migrate
   pnpm --filter @rodic/server db:status
   ```

3. On the `rodic` database, run [the runtime grants](server/prisma/runtime-grants.sql) as `rodic_owner` after the initial migration.

   ```sh
   psql -h 127.0.0.1 -U rodic_owner -d rodic -v ON_ERROR_STOP=1 -f server/prisma/runtime-grants.sql
   ```

4. For a new demo database, set `SEED_DEMO=1` and `DEMO_PASSWORD` to a password between 12 and 1024 characters in `.env`, then run `pnpm --filter @rodic/server db:seed`. The fixture inserts once per database and retains subsequent edits. Start the API with the command below.

   ```sh
   pnpm --filter @rodic/server dev
   ```

5. In a separate terminal, run the client or build its assets.

   ```sh
   pnpm --filter @rodic/client dev
   pnpm --filter @rodic/client build
   ```

The API serves `GET http://127.0.0.1:3000/api/v1/health`. It returns HTTP 200 with `{"status":"ok","database":"up"}` after a database probe and HTTP 503 with a structured error when the database is unavailable. The Vite development server proxies `/api` to Express using the configured port. Set `HOST=0.0.0.0` in environments that need external API access.

## Frontend

Open the URL printed by Vite and sign in with one of the demo accounts. The navigation adapts to each role. The dashboard, RFI register and actions, progress reports, monthly plans, construction alerts, and admin forms use the live API. The bearer token stays in memory, so reloading the browser requires signing in again.

The shared login and dashboard image is [highway.webp](client/public/highway.webp), generated with the built-in ImageGen tool. The generation prompt was “Photorealistic editorial photograph for a construction management web application, aerial oblique wide panorama of a new divided highway under construction in western India. One finished dark asphalt carriageway with clean white lane marks and a parallel unfinished reddish-earth formation, a small yellow road roller for scale, dry scrub and distant low hills, clear early-morning atmosphere. The highway runs diagonally towards the upper right, with the strongest visual interest on the right and a darker, quieter left for a navy text overlay. Crisp natural texture, restrained slate blues and warm ochre, infrastructure annual-report quality, no logos, no text, no borders. Landscape 3:2.”

## Authentication and administration

- Send `{"email":"admin@rodic.example","password":"<DEMO_PASSWORD>"}` to `POST /api/v1/auth/login`. Use the returned `token` in `Authorization: Bearer <token>` on protected requests. `GET /api/v1/auth/me` returns the current profile and accessible package IDs. Tokens expire after 15 minutes. Failed logins are limited to ten attempts per IP in a 15-minute window in the Express process.
- `/api/v1/users` supports admin listing, creation, profile updates, role changes, password replacement, deactivation and package assignment replacement. Role changes clear previous assignments. Password, role and activation changes revoke earlier tokens.
- `/api/v1/packages` lists and reads packages in the user's scope. Admins can create packages, rename them, configure the whole layer sequence before RFI or plan history, and edit Variant A curing waits. New packages start with zero curing hours on supporting layers. Admin writes and their audit events commit together.

## RFI workflow

- `GET /api/v1/rfis` lists revisions visible to the signed-in contractor, engineer or project manager. Filter by `packageId`, `layerId`, `state`, `overdue`, or a chainage interval using both `fromM` and `toM`. Use `search` for a case-insensitive RFI number substring and `page` and `pageSize` for pagination. `GET /api/v1/rfis/:id` includes the revision family and its audit history.
- Contractors create drafts with `POST /api/v1/rfis` using `packageId`, `layerId`, `fromM`, `toM`, and `description`. They can edit a draft with `PATCH /api/v1/rfis/:id`, submit it with `POST /api/v1/rfis/:id/submit`, and create a correction from a rejected revision with `POST /api/v1/rfis/:id/revisions`.
- Engineers use `POST /api/v1/rfis/:id/schedule`, `/inspect`, and `/decision` with `scheduledFor`, `notes`, and `outcome`, respectively. Rejections and partial approvals require a `reason`. A partial approval also takes `approvedRange` and returns the updated `revision` and a `correctionDraft` for the rejected stretches. Each revision action takes `expectedVersion` from the last response.
- Supply `fromM` and `toM` as integer metres or km+m labels. Ranges use inclusive starts and exclusive ends, so adjacent stretches can share an endpoint. An upper-layer request requires complete approval and elapsed curing across the immediate lower layer. Errors return missing stretches and still-curing stretches with their eligibility times.

## Demo fixtures

All demo logins default to **`Roadworks-demo-2026!`** in Compose. Use the same value for `DEMO_PASSWORD` when manually seeding a local demo if you want the documented credentials. All seeded accounts use the password supplied on the first seed run.

| Role | Demo email |
| --- | --- |
| Admin | `admin@rodic.example` |
| Contractor | `contractor@rodic.example` |
| Engineer | `engineer-one@rodic.example` |
| Project Manager | `manager@rodic.example` |

`engineer-two@rodic.example` and `contractor-two@rodic.example` are also available for the concurrent inspection and package isolation demos.

In PKG-1, the GSB approvals on `10+000–10+500` and `10+700–11+000` are old enough to accept WMM. The gap contains a rejected revision and a correction draft. WMM begins with zero approved metres. WMM serial 1 on `11+000–11+300` is inspected and ready for the concurrent decision demo. A second WMM RFI is overdue. The GSB stretch at `11+500–11+700` has 18 hours of curing remaining when seeded. PKG-2 provides a separate access scope. The sample plan spans the previous, current and next IST months.

## User workflows

| Role | Typical workflow |
| --- | --- |
| Contractor | Select an assigned package and layer, enter chainage, save or submit the RFI, and resubmit a correction from its history. |
| Engineer | Find a submitted RFI, schedule it, record inspection remarks, then approve, reject, or partially approve the range. |
| Project manager | Upload monthly targets from the sample CSV format, inspect layer totals and the clickable strip, and review overdue inspections and stuck stretches. |
| Admin | Create accounts and packages, assign package memberships, and configure unused layer sequences and curing waits. |

### Panel walkthrough

1. As the contractor, request WMM from `10+000` to `11+000` in PKG-1. The API identifies `10+500 to 10+700` as missing GSB approval.
2. Submit WMM from `10+000` to `10+500`. As an engineer, schedule and inspect the RFI, then approve only `10+000` to `10+300` and enter a reason for rejecting the remainder.
3. As the project manager, check that WMM shows `0.3 km` approved. Open the approved segment in the strip and follow its RFI link. The contractor can find the `/R1` correction for `10+300` to `10+500` in the revision history.
4. Sign in to separate browser profiles as the two engineers, open `PKG-1/WMM/0001` in both, and confirm full approval together. One decision succeeds. The other returns a conflict and shows the current revision after reload. Run the panel integration test on a fresh seed to check the race repeatably.

## Business rules and assumptions

- Packages span `0+000` to `20+000`. The default layer sequence is Embankment, Subgrade, GSB, WMM, DBM, then BC. Layer order freezes after the package has RFI or plan history. One contractor organization is assumed per package.
- The server enforces Draft → Submitted → Scheduled → Inspected → Approved, Rejected, or Partly approved. Drafts reserve their range. Original drafts can change their extent. Correction drafts preserve the rejected extent and belong to the original series.
- Chainage is integer metres in half-open intervals `[start, end)`. The algorithm sorts and merges adjacent or overlapping approved intervals, clips them to the request and subtracts their union to identify gaps. The sum of the merged intervals gives unique approved length. PostgreSQL prevents overlapping active claims within the same package and layer.
- Under **Variant A**, every requested point above Embankment requires approval of the immediate lower layer and elapsed curing on its supporting segment. The wait comes from `layer_curing_rules` and is measured from each segment's approval time. PKG-1 seeds 24 hours after GSB and 72 after DBM. A changed wait applies on the next acceptance check, including submission of a saved draft.
- A partial approval must fit within one requested interval and leave some requested length unapproved. The split stores the remaining pieces as rejected. An interior split can produce two disjoint pieces in one correction draft. The original revision and audit history are preserved. Only the approved piece contributes to progress.
- Writes lock the package before checking or changing coverage and numbering. The expected revision version and state are checked when updating. PostgreSQL range exclusion and revision uniqueness provide an independent guard. The decision, segment changes, correction and audit events commit in one transaction. A competing decision returns HTTP 409.
- Planning uses IST calendar days and distributes monthly targets evenly across each month. The delay is measured from the latest date the current actual coverage meets on the cumulative plan. Monitoring uses elapsed hours and days. A submitted upper-layer range counts as started, and scheduling alone does not remove an overdue inspection.

## Progress, plans and monitoring

Use `GET /api/v1/dashboard` for the signed-in role's summary. Engineers and project managers can read `/api/v1/packages/:id/progress`, `/strip`, `/monitoring`, and `/plans` for assigned packages.

- Actual progress is the union of approved portions, including partly approved RFIs. Charts show cumulative planned and actual kilometres at IST month ends and at the current snapshot. Future month ends show planned kilometres.
- Monthly targets are spread uniformly across IST calendar days. Days behind is the distance to the latest date whose cumulative plan is within today's actual coverage. If actual meets today's target, delay is zero. A layer without a plan returns `null`. The date before the first planned month provides the initial zero baseline.
- Strip precedence is approved, under inspection, rejected, then not started. Draft reservations leave the display status unchanged. Each run includes intersecting RFI references, including historical decisions.
- A stuck alert subtracts every submitted next-layer stretch from approvals older than 30 elapsed days. Approval of the final layer creates no stuck alert. An RFI is overdue after more than 48 elapsed hours while waiting for inspection.

### Monthly plan CSV

Project managers upload [sample-monthly-plan.csv](server/prisma/sample-monthly-plan.csv) using `POST /api/v1/packages/:id/plans/import?expectedPlanVersion=<version>` with a `text/csv` body. Fetch `/plans` first for the current version. Use the header `month,layerCode,targetKm`, `YYYY-MM` months, package layer codes, and values from 0 to 20 km with up to three decimal places. A duplicate month/layer entry returns a row-level error. The cumulative target for a layer cannot exceed the package length.

An import atomically replaces all targets for the months named in the file. A layer omitted from a replaced month contributes zero. For one month, use `PUT /api/v1/packages/:id/plans/:month` with `expectedPlanVersion` and a `targets` array of `layerCode` and `targetKm` values. An empty array clears the month. A stale version returns HTTP 409.

## API tests

Start the API against a fresh, disposable migrated and seeded PostgreSQL database such as `rodic_test`. Adjust the database name in the grants script for the test database. The Jest and Supertest suites change assignments and advance RFIs. The database checks and rollback test use the owner URL for the disposable database. Start a fresh API process for each run.

```powershell
$env:TEST_BASE_URL = 'http://127.0.0.1:3000'
$env:TEST_DEMO_PASSWORD = 'Roadworks-demo-2026!'
$env:TEST_MIGRATION_DATABASE_URL = 'postgresql://rodic_owner:rodic_owner_local@127.0.0.1:5432/rodic_test'
pnpm --filter @rodic/server test
```

On a fresh seed, isolate the panel walkthrough with `pnpm --filter @rodic/server test -t "runs the exact panel"`. It checks the missing GSB stretch, the 0.3 km WMM partial approval and correction revision, and two engineers competing to approve a separate eligible RFI.

**47 tests across five suites** passed on PostgreSQL 17.12 during Stage 8 and again in Stage 9 after applying the deployment database grants. The standalone panel test also passed on a fresh seed. The production frontend build, Prisma schema validation and client generation, database migration, repeat seed and four role workflows in Edge passed. The full and production dependency audits reported no known vulnerabilities at Stage 8 verification. See [project context](PROJECT_CONTEXT.md) for the verification record.

The Docker images built in a disposable Linux VM. From a fresh PostgreSQL volume, `docker compose up` applied the migration and seed, served an RFI deep link and returned database readiness through Nginx. All four roles signed in, including both engineer accounts. Re-running setup reported `Demo data already seeded` and left exactly one seed audit marker. The two seeded GSB ranges matched the panel walkthrough.
