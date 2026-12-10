-- ClinicFlow Milestone 4: Appointments, Lifecycle Status, and Database-Enforced Overlap Exclusion Constraints

-- Enable btree_gist for scalar + tstzrange GiST exclusion constraints
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- CreateEnum
CREATE TYPE "AppointmentStatus" AS ENUM ('BOOKED', 'CHECKED_IN', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');

-- CreateTable
CREATE TABLE "appointments" (
    "id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "doctor_id" UUID NOT NULL,
    "slot_start_at" TIMESTAMPTZ(6) NOT NULL,
    "slot_end_at" TIMESTAMPTZ(6) NOT NULL,
    "status" "AppointmentStatus" NOT NULL DEFAULT 'BOOKED',
    "checked_in_at" TIMESTAMPTZ(6),
    "started_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by_user_id" UUID,
    "cancellation_reason" VARCHAR(255),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "appointments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "appointments_duration_30m_check" CHECK ("slot_end_at" = "slot_start_at" + INTERVAL '30 minutes')
);

-- CreateIndex
CREATE INDEX "appointments_doctor_id_slot_start_at_idx" ON "appointments"("doctor_id", "slot_start_at");
CREATE INDEX "appointments_patient_id_slot_start_at_idx" ON "appointments"("patient_id", "slot_start_at");
CREATE INDEX "appointments_doctor_id_status_slot_start_at_idx" ON "appointments"("doctor_id", "status", "slot_start_at");

-- Partial unique index for fast active doctor-slot lookup
CREATE UNIQUE INDEX "appointments_doctor_slot_active_uq" ON "appointments"("doctor_id", "slot_start_at") WHERE ("status" <> 'CANCELLED');

-- Doctor-level GiST exclusion constraint: prevent overlapping active appointments for the same doctor
ALTER TABLE "appointments"
  ADD CONSTRAINT "appointments_doctor_no_active_overlap"
  EXCLUDE USING gist (
    "doctor_id" WITH =,
    tstzrange("slot_start_at", "slot_end_at", '[)') WITH &&
  )
  WHERE ("status" <> 'CANCELLED');

-- Patient-level GiST exclusion constraint: prevent overlapping active appointments for the same patient across any doctors
ALTER TABLE "appointments"
  ADD CONSTRAINT "appointments_patient_no_active_overlap"
  EXCLUDE USING gist (
    "patient_id" WITH =,
    tstzrange("slot_start_at", "slot_end_at", '[)') WITH &&
  )
  WHERE ("status" <> 'CANCELLED');

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_doctor_id_fkey" FOREIGN KEY ("doctor_id") REFERENCES "doctor_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_cancelled_by_user_id_fkey" FOREIGN KEY ("cancelled_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
