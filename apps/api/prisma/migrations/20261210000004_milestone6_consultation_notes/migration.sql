-- ClinicFlow Milestone 6: Consultation Notes & AI Summary Workflow

-- CreateEnum
CREATE TYPE "ReviewStatus" AS ENUM ('PENDING_REVIEW', 'REVIEWED', 'FAILED');

-- CreateTable
CREATE TABLE "consultation_notes" (
    "id" UUID NOT NULL,
    "appointment_id" UUID NOT NULL,
    "doctor_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "raw_notes" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "consultation_notes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "consultation_notes_raw_notes_not_blank_check" CHECK (length(btrim("raw_notes")) > 0)
);

-- CreateIndex
CREATE UNIQUE INDEX "consultation_notes_appointment_id_key" ON "consultation_notes"("appointment_id");
CREATE INDEX "consultation_notes_doctor_id_idx" ON "consultation_notes"("doctor_id");
CREATE INDEX "consultation_notes_patient_id_idx" ON "consultation_notes"("patient_id");

-- CreateTable
CREATE TABLE "ai_summaries" (
    "id" UUID NOT NULL,
    "consultation_note_id" UUID NOT NULL,
    "generated_summary" TEXT,
    "edited_summary" TEXT,
    "review_status" "ReviewStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
    "provider_name" VARCHAR(100),
    "model_identifier" VARCHAR(200),
    "requested_by_doctor_id" UUID NOT NULL,
    "reviewed_by_doctor_id" UUID,
    "reviewed_at" TIMESTAMPTZ(6),
    "failure_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ai_summaries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ai_summaries_consultation_note_id_key" ON "ai_summaries"("consultation_note_id");
CREATE INDEX "ai_summaries_review_status_idx" ON "ai_summaries"("review_status");
CREATE INDEX "ai_summaries_requested_by_doctor_id_idx" ON "ai_summaries"("requested_by_doctor_id");

-- AddForeignKey
ALTER TABLE "consultation_notes" ADD CONSTRAINT "consultation_notes_appointment_id_fkey" FOREIGN KEY ("appointment_id") REFERENCES "appointments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "consultation_notes" ADD CONSTRAINT "consultation_notes_doctor_id_fkey" FOREIGN KEY ("doctor_id") REFERENCES "doctor_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "consultation_notes" ADD CONSTRAINT "consultation_notes_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_summaries" ADD CONSTRAINT "ai_summaries_consultation_note_id_fkey" FOREIGN KEY ("consultation_note_id") REFERENCES "consultation_notes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ai_summaries" ADD CONSTRAINT "ai_summaries_requested_by_doctor_id_fkey" FOREIGN KEY ("requested_by_doctor_id") REFERENCES "doctor_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ai_summaries" ADD CONSTRAINT "ai_summaries_reviewed_by_doctor_id_fkey" FOREIGN KEY ("reviewed_by_doctor_id") REFERENCES "doctor_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;