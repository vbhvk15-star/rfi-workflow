BEGIN;

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA "public";

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('CONTRACTOR', 'ENGINEER', 'PROJECT_MANAGER', 'ADMIN');

-- CreateEnum
CREATE TYPE "RfiState" AS ENUM ('DRAFT', 'SUBMITTED', 'SCHEDULED', 'INSPECTED', 'APPROVED', 'REJECTED', 'PARTLY_APPROVED');

-- CreateEnum
CREATE TYPE "SegmentDisposition" AS ENUM ('RESERVED', 'APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "role" "UserRole" NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "auth_version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "packages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "length_m" INTEGER NOT NULL DEFAULT 20000,
    "plan_version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "packages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "package_members" (
    "package_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,

    CONSTRAINT "package_members_pkey" PRIMARY KEY ("package_id","user_id")
);

-- CreateTable
CREATE TABLE "package_layers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "package_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "package_layers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "layer_curing_rules" (
    "support_layer_id" UUID NOT NULL,
    "wait_hours" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "layer_curing_rules_pkey" PRIMARY KEY ("support_layer_id")
);

-- CreateTable
CREATE TABLE "rfi_series" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "package_id" UUID NOT NULL,
    "layer_id" UUID NOT NULL,
    "serial_no" INTEGER NOT NULL,

    CONSTRAINT "rfi_series_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rfi_revisions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "series_id" UUID NOT NULL,
    "revision_no" INTEGER NOT NULL,
    "previous_id" UUID,
    "state" "RfiState" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 0,
    "description" TEXT NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "submitted_at" TIMESTAMPTZ(3),
    "scheduled_for" TIMESTAMPTZ(3),
    "scheduled_by" UUID,
    "scheduled_at" TIMESTAMPTZ(3),
    "inspected_by" UUID,
    "inspected_at" TIMESTAMPTZ(3),
    "inspection_notes" TEXT,
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "rejection_reason" TEXT,

    CONSTRAINT "rfi_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rfi_segments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "revision_id" UUID NOT NULL,
    "series_id" UUID NOT NULL,
    "package_id" UUID NOT NULL,
    "layer_id" UUID NOT NULL,
    "from_m" INTEGER NOT NULL,
    "to_m" INTEGER NOT NULL,
    "disposition" "SegmentDisposition" NOT NULL DEFAULT 'RESERVED',
    "approved_at" TIMESTAMPTZ(3),

    CONSTRAINT "rfi_segments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "monthly_plans" (
    "package_id" UUID NOT NULL,
    "layer_id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "target_m" INTEGER NOT NULL,
    "updated_by" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "monthly_plans_pkey" PRIMARY KEY ("package_id","layer_id","month")
);

-- CreateTable
CREATE TABLE "audit_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "actor_id" UUID NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "action" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT NOT NULL,
    "package_id" UUID,
    "before" JSONB,
    "after" JSONB,

    CONSTRAINT "audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "packages_code_key" ON "packages"("code");

-- CreateIndex
CREATE INDEX "package_members_user_id_idx" ON "package_members"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "package_layers_package_id_id_key" ON "package_layers"("package_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "package_layers_package_id_code_key" ON "package_layers"("package_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "package_layers_package_id_position_key" ON "package_layers"("package_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "rfi_series_package_id_layer_id_serial_no_key" ON "rfi_series"("package_id", "layer_id", "serial_no");

-- CreateIndex
CREATE UNIQUE INDEX "rfi_series_id_package_id_layer_id_key" ON "rfi_series"("id", "package_id", "layer_id");

-- CreateIndex
CREATE INDEX "rfi_revisions_state_submitted_at_idx" ON "rfi_revisions"("state", "submitted_at");

-- CreateIndex
CREATE UNIQUE INDEX "rfi_revisions_series_id_revision_no_key" ON "rfi_revisions"("series_id", "revision_no");

-- CreateIndex
CREATE UNIQUE INDEX "rfi_revisions_series_id_id_key" ON "rfi_revisions"("series_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "rfi_revisions_series_id_previous_id_key" ON "rfi_revisions"("series_id", "previous_id");

-- CreateIndex
CREATE INDEX "rfi_segments_revision_id_idx" ON "rfi_segments"("revision_id");

-- CreateIndex
CREATE INDEX "rfi_segments_package_id_layer_id_disposition_approved_at_idx" ON "rfi_segments"("package_id", "layer_id", "disposition", "approved_at");

-- CreateIndex
CREATE INDEX "audit_events_entity_type_entity_id_occurred_at_id_idx" ON "audit_events"("entity_type", "entity_id", "occurred_at", "id");

-- CreateIndex
CREATE INDEX "audit_events_package_id_occurred_at_id_idx" ON "audit_events"("package_id", "occurred_at", "id");

-- AddForeignKey
ALTER TABLE "package_members" ADD CONSTRAINT "package_members_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "packages"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "package_members" ADD CONSTRAINT "package_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "package_layers" ADD CONSTRAINT "package_layers_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "packages"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "layer_curing_rules" ADD CONSTRAINT "layer_curing_rules_support_layer_id_fkey" FOREIGN KEY ("support_layer_id") REFERENCES "package_layers"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "rfi_series" ADD CONSTRAINT "rfi_series_package_id_layer_id_fkey" FOREIGN KEY ("package_id", "layer_id") REFERENCES "package_layers"("package_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "rfi_revisions" ADD CONSTRAINT "rfi_revisions_series_id_fkey" FOREIGN KEY ("series_id") REFERENCES "rfi_series"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "rfi_revisions" ADD CONSTRAINT "rfi_revisions_series_id_previous_id_fkey" FOREIGN KEY ("series_id", "previous_id") REFERENCES "rfi_revisions"("series_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "rfi_revisions" ADD CONSTRAINT "rfi_revisions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "rfi_revisions" ADD CONSTRAINT "rfi_revisions_scheduled_by_fkey" FOREIGN KEY ("scheduled_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "rfi_revisions" ADD CONSTRAINT "rfi_revisions_inspected_by_fkey" FOREIGN KEY ("inspected_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "rfi_revisions" ADD CONSTRAINT "rfi_revisions_decided_by_fkey" FOREIGN KEY ("decided_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "rfi_segments" ADD CONSTRAINT "rfi_segments_series_id_revision_id_fkey" FOREIGN KEY ("series_id", "revision_id") REFERENCES "rfi_revisions"("series_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "rfi_segments" ADD CONSTRAINT "rfi_segments_series_id_package_id_layer_id_fkey" FOREIGN KEY ("series_id", "package_id", "layer_id") REFERENCES "rfi_series"("id", "package_id", "layer_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "monthly_plans" ADD CONSTRAINT "monthly_plans_package_id_layer_id_fkey" FOREIGN KEY ("package_id", "layer_id") REFERENCES "package_layers"("package_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "monthly_plans" ADD CONSTRAINT "monthly_plans_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "packages"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Domain checks kept with the Prisma-managed schema.
ALTER TABLE "users"
    ADD CONSTRAINT "users_normalized_email" CHECK (email <> '' AND email = lower(btrim(email))),
    ADD CONSTRAINT "users_auth_version_nonnegative" CHECK (auth_version >= 0);

ALTER TABLE "packages"
    ADD CONSTRAINT "packages_fixed_length" CHECK (length_m = 20000),
    ADD CONSTRAINT "packages_plan_version_nonnegative" CHECK (plan_version >= 0);

ALTER TABLE "package_layers"
    ADD CONSTRAINT "package_layers_positive_position" CHECK (position > 0);

ALTER TABLE "layer_curing_rules"
    ADD CONSTRAINT "layer_curing_rules_nonnegative_wait" CHECK (wait_hours >= 0);

ALTER TABLE "rfi_series"
    ADD CONSTRAINT "rfi_series_positive_serial" CHECK (serial_no > 0);

ALTER TABLE "rfi_revisions"
    ADD CONSTRAINT "rfi_revisions_valid_predecessor" CHECK (
        (revision_no = 0 AND previous_id IS NULL)
        OR (revision_no > 0 AND previous_id IS NOT NULL AND previous_id <> id)
    ),
    ADD CONSTRAINT "rfi_revisions_nonnegative_version" CHECK (version >= 0),
    ADD CONSTRAINT "rfi_revisions_submission_fields" CHECK (
        (submitted_at IS NOT NULL) = (state <> 'DRAFT')
    ),
    ADD CONSTRAINT "rfi_revisions_schedule_fields" CHECK (
        num_nonnulls(scheduled_at, scheduled_for, scheduled_by) =
        CASE WHEN state IN ('DRAFT', 'SUBMITTED') THEN 0 ELSE 3 END
    ),
    ADD CONSTRAINT "rfi_revisions_inspection_fields" CHECK (
        num_nonnulls(inspected_at, inspected_by, nullif(btrim(inspection_notes), '')) =
        CASE WHEN state IN ('DRAFT', 'SUBMITTED', 'SCHEDULED') THEN 0 ELSE 3 END
        AND (inspection_notes IS NULL OR btrim(inspection_notes) <> '')
    ),
    ADD CONSTRAINT "rfi_revisions_decision_fields" CHECK (
        num_nonnulls(decided_at, decided_by) =
        CASE WHEN state IN ('APPROVED', 'REJECTED', 'PARTLY_APPROVED') THEN 2 ELSE 0 END
    ),
    ADD CONSTRAINT "rfi_revisions_rejection_reason" CHECK (
        (rejection_reason IS NOT NULL) = (state IN ('REJECTED', 'PARTLY_APPROVED'))
        AND (rejection_reason IS NULL OR btrim(rejection_reason) <> '')
    ),
    ADD CONSTRAINT "rfi_revisions_workflow_chronology" CHECK (
        updated_at >= created_at
        AND (submitted_at IS NULL OR submitted_at >= created_at)
        AND (scheduled_at IS NULL OR scheduled_at >= submitted_at)
        AND (inspected_at IS NULL OR inspected_at >= scheduled_at)
        AND (decided_at IS NULL OR decided_at >= inspected_at)
    );

ALTER TABLE "rfi_segments"
    ADD CONSTRAINT "rfi_segments_chainage_bounds" CHECK (from_m >= 0 AND from_m < to_m AND to_m <= 20000),
    ADD CONSTRAINT "rfi_segments_approval_timestamp" CHECK (
        (approved_at IS NOT NULL) = (disposition = 'APPROVED')
    ),
    ADD CONSTRAINT "rfi_segments_no_claimed_overlap" EXCLUDE USING gist (
        package_id WITH =,
        layer_id WITH =,
        int4range(from_m, to_m, '[)') WITH &&
    ) WHERE (disposition IN ('RESERVED', 'APPROVED'));

ALTER TABLE "monthly_plans"
    ADD CONSTRAINT "monthly_plans_first_of_month" CHECK (isfinite(month) AND extract(day FROM month) = 1),
    ADD CONSTRAINT "monthly_plans_target_bounds" CHECK (target_m BETWEEN 0 AND 20000);

ALTER TABLE "audit_events"
    ADD CONSTRAINT "audit_events_requires_snapshot" CHECK ("before" IS NOT NULL OR "after" IS NOT NULL);

CREATE FUNCTION "audit_events_reject_change"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Audit events are append-only' USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER "audit_events_block_mutation"
BEFORE UPDATE OR DELETE OR TRUNCATE ON "audit_events"
FOR EACH STATEMENT EXECUTE FUNCTION "audit_events_reject_change"();

COMMIT;
