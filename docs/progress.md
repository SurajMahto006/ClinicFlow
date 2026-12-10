# Project Progress — ClinicFlow

---

## 1. Milestone Roadmap

| Milestone | Scope | Status |
| :--- | :--- | :--- |
| **Milestone 0** | Engineering Foundation & Documentation (`AGENTS.md`, `KB.md`, `docs/*`) | **Completed** |
| **Milestone 1** | Repository Workspace, Backend & Frontend Foundation, CI (`apps/api`, `apps/web`, `packages/shared`, `e2e`, Express/Pino/Helmet/Zod, Prisma/PostgreSQL, `/health` & `/ready`, Vite/React shell, Vitest + Supertest, GitHub Actions CI) | **Completed (Live DB integration test pending local/cloud PostgreSQL)** |
| **Milestone 2** | Database Core Schema & Authentication/RBAC (Users, Patient/Doctor profiles, Refresh sessions, Append-only Audit logs, Argon2id, `jose` JWT cookies, CSRF/Origin checks, Auth endpoints, Doctor provisioning CLI/service, Unit/Security/Integration tests) | **Completed (Live DB migration & integration tests pending local/cloud PostgreSQL)** |
| **Milestone 3** | Doctor Scheduling & Slot Availability Engine (Weekly schedules, clinic-wide & doctor-specific holidays, exceptions, blocked slots, `Asia/Kolkata` slot generator, 30-day/30-min availability APIs) | **Completed (Live DB migration & integration tests pending local/cloud PostgreSQL)** |
| **Milestone 4** | Appointment Booking, Concurrency Control & Queue Lifecycle (`appointments` schema, dual `btree_gist` GiST exclusion constraints, `409` mapping, cancellation policy `ADR-005`, live slot availability wiring, queue/status transitions, concurrency & constraint test suite) | **Completed (Live DB migration & integration tests pending local/cloud PostgreSQL)** |
| **Milestone 5** | Frontend Foundation & Core Patient/Doctor Portals (Vite, React, Tailwind, shadcn/ui, React Router, TanStack Query, RHF + Zod, Patient booking/history, Doctor schedule/queue) | **Next Planned** |
| **Milestone 6** | Consultation Notes & AI Summary Workflow (Raw notes persistence, provider-independent `ConsultationSummarizer` interface, manual trigger, failure isolation, doctor review/edit UI) | Planned |
| **Milestone 7** | End-to-End Verification & Production Hardening (Playwright E2E suite, accessibility & security review, deployment configs for Vercel/Render/Managed PostgreSQL) | Planned |

---

## 2. Completed Work

### Milestone 0 — Engineering Foundation & Documentation
- Inspected repository (`C:\Users\Lenovo\Desktop\ClinicFlow`) and verified clean Git `main` branch with no prior files or commits.
- Created `AGENTS.md` with permanent session rules and domain/security invariants.
- Created `KB.md` as concise project knowledge base and navigation index.
- Created complete `docs/` suite:
  - `docs/requirements.md` (separating confirmed requirements, assumptions, and 12 unresolved client questions)
  - `docs/architecture.md`
  - `docs/database-design.md`
  - `docs/api-contract.md`
  - `docs/security-and-privacy.md`
  - `docs/testing-strategy.md`
  - `docs/deployment.md`
  - `docs/decisions.md` (including Milestone 1 minimum dependency recommendation)
  - `docs/progress.md`

### Milestone 1 — Engineering Foundation
- Configured npm workspaces (`apps/api`, `apps/web`, `packages/shared`, `e2e`), `.gitignore`, `tsconfig.base.json`, `eslint.config.mjs`, and `package-lock.json`.
- Built `@clinicflow/shared` with confirmed clinic operating constants (`Asia/Kolkata`, Mon–Sat `09:00–17:00`, 30-min slots, active vs cancelled statuses) and `ApiErrorEnvelope` / health contracts.
- Built `@clinicflow/api`: Zod env validation (`postgresql://` enforced), Pino structured logging with field redaction, Helmet/CORS/rate-limiting middleware, request ID tracking, centralized error handler, Prisma PostgreSQL lifecycle (`SELECT 1` readiness timeout guard + graceful shutdown), baseline Prisma PostgreSQL migration, `/health`, `/ready`, and `/api/v1` base route.
- Built `@clinicflow/web`: React + TypeScript + Vite + Tailwind CSS v4 shell, React Router, TanStack Query, Zod env validation, and typed `apiClient`.
- Added Vitest + Supertest unit/app test suites (21 tests passing across `shared`, `api`, and `web`) plus PostgreSQL integration test suite (`apps/api/tests/db.integration.test.ts`).
- Configured `.github/workflows/ci.yml` with lockfile install (`npm ci`), PostgreSQL 16 service container, Prisma generate/migrate, build, typecheck, lint, unit tests, and PostgreSQL integration tests.

### Milestone 2 — Database Core Schema & Authentication/RBAC
- Installed `argon2` and `jose` in `@clinicflow/api`.
- Updated `@clinicflow/shared` with V1 `USER_ROLES` (`PATIENT`, `DOCTOR`), strict `UQ-09` `registerPatientSchema`, `loginSchema`, `changePasswordSchema`, CSRF constants, and `AuthenticatedUserDto`.
- Implemented Milestone 2 Prisma models (`User`, `PatientProfile`, `DoctorProfile`, `RefreshSession`, `AuditLog`) and PostgreSQL migration `20261210000001_milestone2_auth_rbac_audit` (including `TIMESTAMPTZ`, `LOWER(email)` unique index, and PostgreSQL `audit_logs_immutable` trigger blocking `UPDATE`/`DELETE`).
- Implemented Argon2id password hashing + dummy-hash timing guard, `jose` HS256 JWT signing/verification, SHA-256 refresh token hashing, `HttpOnly`/`SameSite=Lax` cookie helpers, strict Origin/Referer validation, double-submit CSRF middleware, and append-only `audit.service.ts`.
- Implemented `/api/v1/auth/*` (`csrf`, `register`, `login`, `refresh`, `logout`, `change-password`, `me`) with auth rate limiting, atomic concurrency-safe refresh rotation, family revocation on replay, immediate session revocation on password change/deactivation, RBAC/ownership isolation guards (`authorization.ts`), and controlled doctor provisioning (`provisionDoctor` + `doctor:provision` CLI).
- Updated `apps/web` `apiClient.ts` to forward `X-CSRF-Token` from `cf_csrf` cookie on unsafe methods.
- Verified 38/38 unit & security tests passing across `shared`, `api`, and `web`, and authored PostgreSQL integration tests in `apps/api/tests/auth.integration.test.ts`.

### Milestone 3 — Doctor Scheduling & Slot Availability Engine
- Added confirmed scheduling constants (`MAX_BOOKING_HORIZON_DAYS = 30`, `MIN_BOOKING_NOTICE_MINUTES = 30`), Zod schemas, and DTOs to `@clinicflow/shared`.
- Implemented deterministic `Asia/Kolkata` timezone helpers (`apps/api/src/lib/timezone.ts`) with unit tests covering midnight UTC boundaries, Sunday weekday detection, and half-open `[)` interval generation/overlap checks.
- Added `DoctorWeeklySchedule`, `ScheduleException`, `Holiday`, and `BlockedSlot` Prisma models and additive migration `20261210000002_milestone3_scheduling` (PostgreSQL `CHECK` constraints for Mon–Sat `09:00–17:00` 30-min boundaries and partial unique indexes `holidays_clinic_date_uq` / `holidays_doctor_date_uq`).
- Implemented `doctorDirectory.service.ts`, `schedule.service.ts` (own-schedule CRUD + `FOR UPDATE` weekly replacement serialization + audit logging), `clinicHoliday.service.ts` + CLI (`holiday:add` / `holiday:remove`), and `availability.service.ts` (enforcing holiday > exception > weekly precedence, blocks, 30-day horizon, 30-min notice, and `OccupiedIntervalLookup` port returning provisional availability notice until Milestone 4).
- Mounted `/api/v1/doctors` (`GET /`, `GET /:doctorId`, `GET /:doctorId/slots`) and `/api/v1/doctor/schedule` (`GET /`, `PUT /weekly`, `POST/DELETE /exceptions`, `POST/DELETE /holidays`, `POST/DELETE /blocks`).
- Added unit tests (`availability.test.ts`, `timezone.test.ts`, `scheduling.test.ts`), route security tests (`app.test.ts`), and PostgreSQL integration tests (`scheduling.integration.test.ts`).

### Milestone 4 — Appointment Booking, Concurrency Control & Queue Lifecycle
- Added Milestone 4 booking, cancellation, lifecycle, and doctor queue contracts to `@clinicflow/shared` (`bookAppointmentSchema`, `cancelAppointmentSchema`, `updateAppointmentStatusSchema`, `patientAppointmentsQuerySchema`, `doctorQueueQuerySchema`) and updated `DoctorSlotsResponseDto` to `availabilityStatus: 'live'`.
- Added `AppointmentStatus` enum and `Appointment` Prisma model plus migration `20261210000003_milestone4_appointments` (`CREATE EXTENSION IF NOT EXISTS btree_gist;`, `appointments_duration_30m_check`, `appointments_doctor_slot_active_uq`, `appointments_doctor_no_active_overlap`, `appointments_patient_no_active_overlap`).
- Implemented `appointmentErrors.ts` (`23P01` / `P2002` constraint mapping to `409 SLOT_CONFLICT` and `409 PATIENT_APPOINTMENT_OVERLAP`) and `appointment.service.ts` (transactional booking revalidating all scheduling rules with `FOR UPDATE` doctor lock, patient isolation, doctor queue ordering, strict forward lifecycle `BOOKED → CHECKED_IN → IN_PROGRESS → COMPLETED`, and `ADR-005` cancellation policy with audit logging).
- Wired `getActiveDoctorAppointmentIntervals` into `availability.service.ts` / `createV1Router` and added active-appointment conflict protection to `replaceWeeklySchedule`, `upsertScheduleException`, `createDoctorHoliday`, `createBlockedSlot`, and `createClinicHoliday`.
- Mounted `/api/v1/appointments` (`POST /`, `GET /me` & `/my`, `GET /:id`, `PATCH`/`POST /:id/cancel`) and `/api/v1/doctor/appointments` (`GET /`, `PATCH /:id/status`, `POST /:id/check-in`, `.../start`, `.../complete`).
- Added unit tests (`appointments.unit.test.ts`, `appointments.test.ts`), route security checks (`app.test.ts`), and comprehensive PostgreSQL integration tests (`appointments.integration.test.ts`, including all 6 mandatory scenarios and direct DB constraint checks).

---

## 3. Verification Status & Remaining Blockers

1. **Verified Locally (Executed After Final Edits):**
   - `prisma validate`, `npm run db:generate`, `npm run build`, `npm run typecheck`, `npm run lint`, and `npm test` (**59/59** unit & security tests across `shared`, `api`, `web`).
2. **CI Pipeline & Migration Readiness Audited (`.github/workflows/ci.yml`):**
   - Verified `postgres:16-alpine` service, `DATABASE_URL`, ordered `npm run db:migrate:deploy` (4 migrations including `btree_gist`, `appointments_duration_30m_check`, `appointments_doctor_no_active_overlap`, `appointments_patient_no_active_overlap`, and `WHERE ("status" <> 'CANCELLED')`), and sequential `npm run test:integration` covering DB readiness, auth refresh-token rotation/replay, `audit_logs` immutability, scheduling, and all 6 mandatory booking/concurrency + raw SQL constraint scenarios.
   - Hardened `appointmentErrors.ts` (`23P01` handling for `PrismaClientKnownRequestError` `P2004`/`P2010` and `PrismaClientUnknownRequestError` `ConnectorError`) and injected `nowProvider` into `replaceWeeklySchedule` for deterministic CI execution regardless of runner date.
   - **CI Execution Status:** Not yet executed on GitHub Actions (no commit/push authorized yet).
3. **Not Yet Executed Locally (Blocked — No PostgreSQL/Docker Installed on Dev Host):**
   - `npm run db:migrate:deploy` against PostgreSQL.
   - `npm run test:integration` (`db.integration.test.ts`, `auth.integration.test.ts`, `scheduling.integration.test.ts`, `appointments.integration.test.ts`).
   - Live `btree_gist` verification on the intended **Render Managed PostgreSQL** instance.
4. **Remaining Client Decisions for Milestones 5–6 (`UQ-04` resolved via `ADR-005`):**
   - **Milestones 5–6 (`UQ-06`, `UQ-07`, `UQ-10`–`UQ-12`):** Cross-doctor note visibility, patient summary visibility, notifications scope, AI summary structure, and legal/retention rules.

---

## 4. Next Planned Task

Verify Milestones 1–4 migrations (`npm run db:migrate:deploy`) and `npm run test:integration` against live PostgreSQL (and confirm `btree_gist` on **Render Managed PostgreSQL**), then begin **Milestone 5: Frontend Foundation & Core Patient/Doctor Portals**.
