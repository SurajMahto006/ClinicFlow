# Testing Strategy — ClinicFlow

> **Approved Tools:** Vitest, Supertest, Playwright
> **Data Policy:** Strictly synthetic data only. Zero real patient data in fixtures, seeds, or automated suites.
> **Integrity Rule:** Tests must never be disabled, skipped, or weakened to mask failures.

---

## 1. Testing Pyramid & Scope

### 1.1 Unit Tests (`Vitest`)
Fast, isolated tests for pure domain logic and frontend units:
- **Backend Scheduling & Timezone Logic:**
  - `Asia/Kolkata` boundary conversion to/from UTC `TIMESTAMPTZ`.
  - 30-minute slot generation within Monday–Saturday `09:00–17:00` (Sunday closed).
  - Holiday, schedule exception, and blocked-slot exclusion math.
  - Cancellation eligibility check (`now < slotStartAt`).
  - Appointment state machine transitions (`BOOKED` → `CHECKED_IN` → `IN_PROGRESS` → `COMPLETED`, plus `CANCELLED`).
- **Backend AI Adapter & Guardrails:**
  - Prompt formatting and response validation (rejecting empty/malformed responses).
  - Failure isolation verifying consultation note persistence is decoupled from AI errors.
- **Frontend Units (`Vitest` + Testing Library as needed):**
  - Zod form schemas, `Asia/Kolkata` display formatting, role route guards, and key booking/queue UI components.

### 1.2 Integration & Concurrency Tests (`Vitest` + `Supertest` + Real PostgreSQL)
Executed against a dedicated ephemeral/test PostgreSQL database with real Prisma migrations applied (never mocked away for booking logic):
- **Authentication & Security:**
  - Registration, Argon2id password verification, `jose` JWT validation, expired/tampered token rejection (`401`).
  - Rate-limiter enforcement (`429`) on auth/AI routes.
- **Authorization & Isolation (BOLA/IDOR):**
  - Patient A cannot view or cancel Patient B's appointments (`403` / `404`).
  - Patient cannot call doctor queue, schedule, or consultation endpoints (`403`).
  - Doctor A cannot view/modify Doctor B's schedule, queue, notes, or AI summaries (`403`).
- **Concurrency, Double-Booking & Patient Non-Overlap (Implemented in `apps/api/tests/appointments.integration.test.ts`):**
  1. **Same patient, different doctors, same day, non-overlapping:** Both bookings succeed (`201 Created`).
  2. **Same patient, different doctors, overlapping intervals:** Second booking fails with HTTP `409 Conflict` (`PATIENT_APPOINTMENT_OVERLAP`).
  3. **Same patient, same doctor, overlapping intervals:** Second booking fails with HTTP `409 Conflict`.
  4. **Adjacent appointments (`[10:00, 10:30)` and `[10:30, 11:00)`):** Both succeed (`201 Created`).
  5. **Cancelled appointment release:** Cancelling an active appointment releases the time interval for both doctor and patient so a subsequent booking succeeds (`201 Created`).
  6. **Concurrent booking races (`Promise.all`):**
     - Two patients concurrently booking the same `(doctorId, slotStartAt)`: **exactly one** returns `201 Created` and the competing request returns `409 Conflict` (`SLOT_CONFLICT`).
     - Same patient concurrently booking overlapping slots across two doctors (or the same doctor): **exactly one** returns `201 Created` and the competing request returns `409 Conflict` (`PATIENT_APPOINTMENT_OVERLAP` / `SLOT_CONFLICT`).
- **AI Failure Resilience:**
  - Simulate AI provider timeout/error via stubbed `ConsultationSummarizer`; assert consultation notes remain 100% unchanged and audit logs record the attempt.

### 1.3 End-to-End Tests (`Playwright`)
Executed against full running frontend + backend + test PostgreSQL with synthetic seed data:
- **Patient Journey:** Register/login → browse doctors → select valid `Asia/Kolkata` date/slot → book appointment → view in history → cancel prior to start time → verify slot becomes bookable again.
- **Doctor Journey:** Login → configure weekly schedule / block a slot / add holiday → view daily queue → check patient in → start consultation → record consultation notes → manually trigger AI summary (using deterministic test stub) → review/edit summary → complete appointment.
- **Responsive & Accessibility Checks:** Verify mobile viewport booking flow and keyboard navigation on core forms/dialogs.

---

## 2. CI Quality Gate & Execution Split

- `npm test` runs deterministic unit and Supertest app tests (`vitest.config.ts` across `@clinicflow/shared`, `@clinicflow/api`, and `@clinicflow/web`) without requiring a live PostgreSQL instance.
- `npm run test:integration` executes `apps/api/vitest.integration.config.ts` (`tests/**/*.integration.test.ts`), requiring a live `DATABASE_URL` pointing to PostgreSQL (run automatically in `.github/workflows/ci.yml` against a `postgres:16-alpine` service container after `npm run db:migrate:deploy`).

Every milestone PR / build must pass:
1. Dependency install via lockfile (`npm ci`).
2. Prisma client generation (`npm run db:generate`) & build (`npm run build`).
3. TypeScript typecheck (`npm run typecheck`) across workspaces.
4. ESLint checks (`npm run lint`).
5. `Vitest` unit + `Supertest` app tests (`npm test`) and PostgreSQL integration/concurrency tests (`npm run test:integration`).
6. `Playwright` E2E suite (on milestones introducing or modifying user-facing flows).
