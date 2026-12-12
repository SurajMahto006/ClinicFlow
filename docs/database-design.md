# Database Design — ClinicFlow

> **Database Engine:** Managed PostgreSQL
> **ORM:** Prisma ORM (`url = env("DATABASE_URL")` for pooled runtime queries; `directUrl = env("DIRECT_URL")` for direct non-pooled migrations; raw SQL in Prisma migrations for PostgreSQL-specific constraints)
> **Timestamp Standard:** All date-time instants MUST be stored as PostgreSQL `TIMESTAMPTZ`.

---

## 1. Core Design Principles

1. **Database-Enforced Integrity:** Double-booking prevention must hold under concurrent requests across multiple API workers—not only in application code.
2. **Explicit Timezones:** `TIMESTAMPTZ` stores exact UTC instants. Clinic-local dates (`YYYY-MM-DD`) and local times (`HH:MM`) for recurring weekly schedules and holidays are anchored to `Asia/Kolkata`.
3. **Separation of Clinical Artifacts:** Raw doctor consultation notes and AI-generated summaries live in separate tables/records so AI failures or edits never overwrite or corrupt original clinical notes.
4. **Immutable Audit Trail:** Security-relevant and clinical-access actions write append-only records to `audit_logs`.
5. **Connection Pooling vs. Direct Migrations:** Application runtime (`PrismaClient` via `DATABASE_URL`) uses the pooled connection endpoint (e.g., Neon `-pooler` / PgBouncer) for query concurrency, while Prisma schema migrations (`DIRECT_URL`) connect directly to PostgreSQL so migration advisory locks succeed without PgBouncer interference.

---

## 2. Conceptual Entity-Relationship Overview

```text
users (1) ──── (0..1) patient_profiles
  │
  └─────────── (0..1) doctor_profiles
                         ├── (0..*) doctor_weekly_schedules
                         ├── (0..*) schedule_exceptions
                         ├── (0..*) blocked_slots
                         └── (0..*) holidays (doctor-scoped or clinic-wide)

patient_profiles (1) ── (0..*) appointments ── (1) doctor_profiles
                                   │
                                   └── (0..1) consultation_notes
                                                  │
                                                  └── (0..1) ai_summaries

users (1) ── (0..*) audit_logs
```

---

## 3. Core Tables & Columns (Design Specification)

*(Exact Prisma model names and migration SQL will be finalized in Milestone 1/2 after resolving open questions in `docs/requirements.md`.)*

### 3.1 `users`, Profiles, & `refresh_sessions` *(Implemented in Milestone 2)*
- **`users`**:
  - `id` (UUID, PK)
  - `email` (`VARCHAR(254)`, unique + case-insensitive unique index `LOWER("email")`)
  - `password_hash` (TEXT — Argon2id)
  - `role` (ENUM: `PATIENT`, `DOCTOR` — V1 roles per UQ-02)
  - `is_active` (BOOLEAN, default `true`)
  - `email_verified_at` (`TIMESTAMPTZ`, nullable — non-blocking per UQ-09)
  - `password_changed_at` (`TIMESTAMPTZ`, nullable)
  - `created_at` (`TIMESTAMPTZ`), `updated_at` (`TIMESTAMPTZ`)
- **`patient_profiles`**:
  - `id` (UUID, PK)
  - `user_id` (UUID, FK → `users.id`, UNIQUE)
  - `full_name` (`VARCHAR(120)`)
  - `phone` (`VARCHAR(20)`, optional per UQ-09; `date_of_birth` and `gender` excluded)
  - `created_at` (`TIMESTAMPTZ`), `updated_at` (`TIMESTAMPTZ`)
- **`doctor_profiles`**:
  - `id` (UUID, PK)
  - `user_id` (UUID, FK → `users.id`, UNIQUE)
  - `full_name` (`VARCHAR(120)`)
  - `specialization` (`VARCHAR(120)`)
  - `qualifications` (`VARCHAR(255)`, nullable)
  - `bio` (TEXT, nullable)
  - `is_accepting_bookings` (BOOLEAN, default `true`)
  - `created_at` (`TIMESTAMPTZ`), `updated_at` (`TIMESTAMPTZ`)
- **`refresh_sessions`**:
  - `id` (UUID, PK)
  - `user_id` (UUID, FK → `users.id`)
  - `family_id` (UUID — groups rotated tokens from one login session for replay revocation)
  - `token_hash` (`CHAR(64)` unique — SHA-256 hex digest; raw tokens are never stored)
  - `replaced_by_id` (UUID, nullable)
  - `expires_at` (`TIMESTAMPTZ`), `revoked_at` (`TIMESTAMPTZ`, nullable)
  - `ip_address` (`VARCHAR(45)`, nullable), `user_agent` (`VARCHAR(255)`, nullable)
  - `created_at` (`TIMESTAMPTZ`)

### 3.2 Scheduling Tables *(Implemented in Milestone 3)*
- **`doctor_weekly_schedules`**:
  - `id` (UUID, PK)
  - `doctor_id` (UUID, FK → `doctor_profiles.id`)
  - `day_of_week` (SMALLINT: 1 = Monday .. 6 = Saturday; Sunday closed per BR-01)
  - `start_time_ist` (`TIME(0)` — bounded within `09:00`–`17:00`, 30-min aligned)
  - `end_time_ist` (`TIME(0)` — bounded within `09:00`–`17:00`, `end_time_ist > start_time_ist`, 30-min aligned)
  - `is_active` (BOOLEAN)
  - Supports multiple non-overlapping windows per day (e.g., split morning/afternoon shifts). Check constraints enforce Monday–Saturday only, clinic hours (`09:00`–`17:00`), and `:00`/`:30` boundaries.
- **`holidays`**:
  - `id` (UUID, PK)
  - `doctor_id` (UUID, FK → `doctor_profiles.id`, nullable: `NULL` = clinic-wide holiday, non-null = doctor-specific holiday per resolved UQ-08)
  - `holiday_date_ist` (DATE)
  - `reason` (`VARCHAR(255)`, nullable)
  - `created_at` (`TIMESTAMPTZ`)
  - Partial unique indexes: `(holiday_date_ist) WHERE doctor_id IS NULL` and `(doctor_id, holiday_date_ist) WHERE doctor_id IS NOT NULL` (preventing duplicate `NULL` clinic-wide rows).
- **`schedule_exceptions`**:
  - Overrides a doctor's default weekly schedule on a specific `date_ist` (e.g., custom hours or day off), unless a holiday applies.
  - `id` (UUID, PK)
  - `doctor_id` (UUID, FK → `doctor_profiles.id`)
  - `exception_date_ist` (DATE)
  - `is_available` (BOOLEAN)
  - `start_time_ist` (`TIME(0)`, nullable when `is_available = false`)
  - `end_time_ist` (`TIME(0)`, nullable when `is_available = false`)
  - `reason` (`VARCHAR(255)`, nullable)
  - Unique on `(doctor_id, exception_date_ist)`; `CHECK` blocks Sundays and validates `09:00`–`17:00` 30-min bounds when `is_available = true`.
- **`blocked_slots`**:
  - Blocks an ad-hoc range within a working day (e.g., emergency break, meeting).
  - `id` (UUID, PK)
  - `doctor_id` (UUID, FK → `doctor_profiles.id`)
  - `start_at` (`TIMESTAMPTZ`)
  - `end_at` (`TIMESTAMPTZ`)
  - `reason` (`VARCHAR(255)`, nullable)
  - Check constraint: `end_at > start_at`.

### 3.3 `appointments` (Concurrency-Critical) *(Implemented in Milestone 4)*
- `id` (UUID, PK)
- `patient_id` (UUID, FK → `patient_profiles.id`)
- `doctor_id` (UUID, FK → `doctor_profiles.id`)
- `slot_start_at` (`TIMESTAMPTZ`, NOT NULL)
- `slot_end_at` (`TIMESTAMPTZ`, NOT NULL)
- `status` (ENUM: `BOOKED`, `CHECKED_IN`, `IN_PROGRESS`, `COMPLETED`, `CANCELLED`)
- `checked_in_at` (`TIMESTAMPTZ`, nullable)
- `started_at` (`TIMESTAMPTZ`, nullable)
- `completed_at` (`TIMESTAMPTZ`, nullable)
- `cancelled_at` (`TIMESTAMPTZ`, nullable)
- `cancelled_by_user_id` (UUID, FK → `users.id`, nullable)
- `cancellation_reason` (TEXT, nullable)
- `created_at` (`TIMESTAMPTZ`), `updated_at` (`TIMESTAMPTZ`)

#### PostgreSQL Booking Integrity Constraints
1. **Fixed Duration Check:**
   `CHECK (slot_end_at = slot_start_at + INTERVAL '30 minutes')`
2. **Dual Active-Overlap Exclusion Constraints (`btree_gist` via custom SQL in Prisma migration):**
   - Enable `btree_gist` (`CREATE EXTENSION IF NOT EXISTS btree_gist;`) and enforce **both** doctor-level and patient-level half-open range exclusion constraints (`[)`) so adjacent appointments (e.g., `10:00–10:30` and `10:30–11:00`) are allowed while any overlapping active intervals fail atomically—even under concurrent requests:
   ```sql
   CREATE EXTENSION IF NOT EXISTS btree_gist;

   -- Prevent overlapping active appointments for the same doctor
   ALTER TABLE appointments
     ADD CONSTRAINT appointments_doctor_no_active_overlap
     EXCLUDE USING gist (
       doctor_id WITH =,
       tstzrange(slot_start_at, slot_end_at, '[)') WITH &&
     )
     WHERE (status <> 'CANCELLED');

   -- Prevent overlapping active appointments for the same patient across any doctors
   ALTER TABLE appointments
     ADD CONSTRAINT appointments_patient_no_active_overlap
     EXCLUDE USING gist (
       patient_id WITH =,
       tstzrange(slot_start_at, slot_end_at, '[)') WITH &&
     )
     WHERE (status <> 'CANCELLED');
   ```
   - **No Per-Day Patient Limit:** Do **NOT** add a unique constraint on `(patient_id, clinic_date)` or restrict patients to one appointment per day; patients may hold multiple non-overlapping or adjacent appointments on the same day.
   - **Partial Unique Lookup Index:** `appointments_doctor_slot_active_uq` on `(doctor_id, slot_start_at) WHERE (status <> 'CANCELLED')` provides fast exact-slot lookup alongside the GiST constraints.
   - **Fixed Duration Constraint:** `appointments_duration_30m_check` (`CHECK (slot_end_at = slot_start_at + INTERVAL '30 minutes')`).
   - **Cancellation Slot Release:** When an appointment transitions to `CANCELLED`, it drops out of the `WHERE (status <> 'CANCELLED')` predicate on both constraints, immediately releasing the time interval for both the doctor and the patient while preserving appointment history.

#### Booking Transaction Pattern
1. Begin PostgreSQL transaction (`READ COMMITTED` with `30s` interactive timeout; `EXCLUDE USING gist` handles concurrent doctor and patient overlap inserts safely even under `READ COMMITTED`).
2. Acquire a `SELECT ... FOR SHARE` row lock on `doctor_profiles` (`is_accepting_bookings = true`) and validate slot falls inside clinic hours, doctor schedule/exceptions, and does not overlap holidays or `blocked_slots`. (`FOR SHARE` allows multiple patients' concurrent bookings to proceed in parallel without artificial serialization lock timeouts, while still serializing safely against `SELECT ... FOR UPDATE` locks taken by schedule/block/holiday mutations.)
3. Insert `appointments` row with `status = 'BOOKED'`.
4. Catch PostgreSQL constraint violations (`23P01` exclusion violation, `23505` unique violation) and map by constraint name:
   - `appointments_patient_no_active_overlap` → HTTP `409 Conflict` (`PATIENT_APPOINTMENT_OVERLAP`)
   - `appointments_doctor_no_active_overlap` / doctor slot unique index → HTTP `409 Conflict` (`SLOT_CONFLICT`)

### 3.4 Consultation Notes & AI Summaries *(Implemented in Milestone 6)*
- **`consultation_notes`**:
  - `id` (UUID, PK)
  - `appointment_id` (UUID, FK → `appointments.id`, UNIQUE)
  - `doctor_id` (UUID, FK → `doctor_profiles.id`)
  - `patient_id` (UUID, FK → `patient_profiles.id`)
  - `raw_notes` (TEXT, NOT NULL; enforced non-blank via PostgreSQL `CHECK` constraint `consultation_notes_raw_notes_not_blank_check`)
  - `created_at` (`TIMESTAMPTZ`), `updated_at` (`TIMESTAMPTZ`)
- **`ai_summaries`**:
  - `id` (UUID, PK)
  - `consultation_note_id` (UUID, FK → `consultation_notes.id`, UNIQUE)
  - `generated_summary` (TEXT, nullable; cleared if a regeneration attempt fails, while `consultation_notes.raw_notes` remains untouched)
  - `edited_summary` (TEXT, nullable until doctor edits/reviews)
  - `review_status` (ENUM `ReviewStatus`: `PENDING_REVIEW`, `REVIEWED`, `FAILED`)
  - `provider_name` (TEXT)
  - `model_identifier` (TEXT, nullable on failure)
  - `requested_by_doctor_id` (UUID, FK → `doctor_profiles.id`)
  - `reviewed_by_doctor_id` (UUID, FK → `doctor_profiles.id`, nullable)
  - `reviewed_at` (`TIMESTAMPTZ`, nullable)
  - `failure_reason` (TEXT, nullable — sanitized message, no raw secrets or clinical text)
  - `created_at` (`TIMESTAMPTZ`), `updated_at` (`TIMESTAMPTZ`)

### 3.5 `audit_logs` *(Implemented in Milestone 2)*
- `id` (UUID, PK)
- `actor_user_id` (UUID, FK → `users.id`, nullable for anonymous failed login)
- `actor_role` (`VARCHAR(32)`, nullable)
- `action` (`VARCHAR(64)` — e.g., `AUTH_REGISTER_SUCCESS`, `AUTH_LOGIN_SUCCESS`, `AUTH_LOGIN_FAILED`, `AUTH_REFRESH_SUCCESS`, `AUTH_REFRESH_REUSE_DETECTED`, `AUTH_LOGOUT`, `AUTH_PASSWORD_CHANGED`, `USER_DEACTIVATED`, `DOCTOR_PROVISIONED`, plus future appointment/clinical actions)
- `resource_type` (`VARCHAR(64)`)
- `resource_id` (UUID, nullable)
- `metadata_json` (JSONB — strictly sanitized; never store passwords, tokens, or raw clinical note dumps)
- `ip_address` (`VARCHAR(45)`, nullable)
- `request_id` (`VARCHAR(64)`, nullable)
- `created_at` (`TIMESTAMPTZ`, default `now()`)
- **Immutability Enforcement:** Protected by PostgreSQL trigger `audit_logs_immutable` (`BEFORE UPDATE OR DELETE`) raising an exception on any mutation attempt.

---

## 4. Indexing & Retention Considerations

- **Indexes:**
  - `appointments(doctor_id, slot_start_at)` for daily queue and slot availability queries.
  - `appointments(patient_id, slot_start_at DESC)` for patient appointment history.
  - `blocked_slots(doctor_id, start_at, end_at)`.
  - `audit_logs(created_at)`, `audit_logs(actor_user_id, created_at)`.
- **Retention:** Clinical records (`appointments`, `consultation_notes`, `ai_summaries`) and `audit_logs` must not be hard-deleted arbitrarily. Exact retention periods are tracked under **UQ-12** in [`docs/requirements.md`](./requirements.md).
