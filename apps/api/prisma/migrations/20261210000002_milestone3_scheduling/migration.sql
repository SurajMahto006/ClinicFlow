-- ClinicFlow Milestone 3: Doctor Weekly Schedules, Schedule Exceptions, Holidays, and Blocked Slots

-- CreateTable
CREATE TABLE "doctor_weekly_schedules" (
    "id" UUID NOT NULL,
    "doctor_id" UUID NOT NULL,
    "day_of_week" SMALLINT NOT NULL,
    "start_time_ist" TIME(0) NOT NULL,
    "end_time_ist" TIME(0) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "doctor_weekly_schedules_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "doctor_weekly_schedules_day_check" CHECK ("day_of_week" BETWEEN 1 AND 6),
    CONSTRAINT "doctor_weekly_schedules_hours_check" CHECK ("start_time_ist" >= TIME '09:00:00' AND "end_time_ist" <= TIME '17:00:00'),
    CONSTRAINT "doctor_weekly_schedules_order_check" CHECK ("end_time_ist" > "start_time_ist"),
    CONSTRAINT "doctor_weekly_schedules_start_30m_check" CHECK (EXTRACT(MINUTE FROM "start_time_ist") IN (0, 30) AND EXTRACT(SECOND FROM "start_time_ist") = 0),
    CONSTRAINT "doctor_weekly_schedules_end_30m_check" CHECK (EXTRACT(MINUTE FROM "end_time_ist") IN (0, 30) AND EXTRACT(SECOND FROM "end_time_ist") = 0)
);

-- CreateTable
CREATE TABLE "schedule_exceptions" (
    "id" UUID NOT NULL,
    "doctor_id" UUID NOT NULL,
    "exception_date_ist" DATE NOT NULL,
    "is_available" BOOLEAN NOT NULL,
    "start_time_ist" TIME(0),
    "end_time_ist" TIME(0),
    "reason" VARCHAR(255),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "schedule_exceptions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "schedule_exceptions_no_sunday_check" CHECK (EXTRACT(ISODOW FROM "exception_date_ist") BETWEEN 1 AND 6),
    CONSTRAINT "schedule_exceptions_window_check" CHECK (
        ("is_available" = false AND "start_time_ist" IS NULL AND "end_time_ist" IS NULL)
        OR
        ("is_available" = true AND "start_time_ist" IS NOT NULL AND "end_time_ist" IS NOT NULL
         AND "start_time_ist" >= TIME '09:00:00'
         AND "end_time_ist" <= TIME '17:00:00'
         AND "end_time_ist" > "start_time_ist"
         AND EXTRACT(MINUTE FROM "start_time_ist") IN (0, 30)
         AND EXTRACT(SECOND FROM "start_time_ist") = 0
         AND EXTRACT(MINUTE FROM "end_time_ist") IN (0, 30)
         AND EXTRACT(SECOND FROM "end_time_ist") = 0)
    )
);

-- CreateTable
CREATE TABLE "holidays" (
    "id" UUID NOT NULL,
    "doctor_id" UUID,
    "holiday_date_ist" DATE NOT NULL,
    "reason" VARCHAR(255),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "holidays_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "blocked_slots" (
    "id" UUID NOT NULL,
    "doctor_id" UUID NOT NULL,
    "start_at" TIMESTAMPTZ(6) NOT NULL,
    "end_at" TIMESTAMPTZ(6) NOT NULL,
    "reason" VARCHAR(255),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "blocked_slots_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "blocked_slots_order_check" CHECK ("end_at" > "start_at")
);

-- CreateIndex
CREATE INDEX "doctor_weekly_schedules_doctor_id_day_of_week_idx" ON "doctor_weekly_schedules"("doctor_id", "day_of_week");

-- CreateIndex
CREATE UNIQUE INDEX "schedule_exceptions_doctor_id_exception_date_ist_key" ON "schedule_exceptions"("doctor_id", "exception_date_ist");

-- CreateIndex
CREATE INDEX "holidays_holiday_date_ist_idx" ON "holidays"("holiday_date_ist");
CREATE INDEX "holidays_doctor_id_holiday_date_ist_idx" ON "holidays"("doctor_id", "holiday_date_ist");

-- Partial unique indexes prevent duplicate clinic-wide (NULL doctor_id) or doctor-specific holidays
CREATE UNIQUE INDEX "holidays_clinic_date_uq" ON "holidays"("holiday_date_ist") WHERE "doctor_id" IS NULL;
CREATE UNIQUE INDEX "holidays_doctor_date_uq" ON "holidays"("doctor_id", "holiday_date_ist") WHERE "doctor_id" IS NOT NULL;

-- CreateIndex
CREATE INDEX "blocked_slots_doctor_id_start_at_end_at_idx" ON "blocked_slots"("doctor_id", "start_at", "end_at");

-- AddForeignKey
ALTER TABLE "doctor_weekly_schedules" ADD CONSTRAINT "doctor_weekly_schedules_doctor_id_fkey" FOREIGN KEY ("doctor_id") REFERENCES "doctor_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_exceptions" ADD CONSTRAINT "schedule_exceptions_doctor_id_fkey" FOREIGN KEY ("doctor_id") REFERENCES "doctor_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_doctor_id_fkey" FOREIGN KEY ("doctor_id") REFERENCES "doctor_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "blocked_slots" ADD CONSTRAINT "blocked_slots_doctor_id_fkey" FOREIGN KEY ("doctor_id") REFERENCES "doctor_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
