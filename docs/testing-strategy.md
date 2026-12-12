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
- **Security & Middleware Hardening (`env.test.ts` + `app.test.ts`):**
  - Production env safety check rejecting `COOKIE_SECURE=false` when `NODE_ENV=production`.
  - `Cache-Control: no-store` & `Pragma: no-cache` verification on `/api/v1/*` responses, `Origin: null` CSRF rejection (`403`), per-doctor-user `keyGenerator` isolation on `AI_RATE_LIMIT_MAX` (`429 AI_RATE_LIMIT_EXCEEDED`), and Prisma `P1001` masking to `503 DATABASE_UNAVAILABLE` without host leakage.
- **Backend AI Adapter & Guardrails:**
  - `packages/shared` schemas & contracts (`consultation.test.ts`).
  - `MockConsultationSummarizer`, `DisabledConsultationSummarizer`, and `validateGeneratedSummaryText` (blocking diagnoses, prescriptions/dosages, empty/oversized output while allowing observational `"no diagnosis"` / `"not prescribed"` language; `consultations.unit.test.ts`).
  - Authenticated AI summary route protection (`401` / `429 AI_RATE_LIMIT_EXCEEDED`) and Pino redaction of `rawNotes`, `generatedSummary`, `editedSummary` (`app.test.ts`).
- **Frontend Units & Component Tests (`Vitest` + React Testing Library in `apps/web/tests/`):**
  - Environment config & `apiClient` single-flight `401` refresh + CSRF forwarding (`foundation.test.ts`).
  - Authentication validation, registration optional phone handling, session expiry + clinical TanStack Query cache clearing, `"Skip to main content"` (`#main-content`) accessibility link check, and strict `PATIENT`/`DOCTOR` route isolation (`auth.test.tsx`).
  - Patient doctor directory search/empty recovery, `Asia/Kolkata` slot grid & clinic holiday notices, booking confirmation + `409` slot refresh, and pre-start cancellation (`patientPortal.test.tsx`).
  - Doctor chronological daily queue, forward lifecycle transitions without `NO_SHOW`, doctor cancellation with confirmation, mobile drawer navigation, weekly schedule/holidays/blocks, `409` active-appointment conflict alerts, and Consultation Notes + AI Summary failure resilience / retry / doctor review UI (`doctorPortal.test.tsx`).
  - *Note:* Frontend suites use mocked `fetch` responses (`jsdom`); they verify UI state, validation, and contract handling rather than live backend persistence.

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
- **AI Failure Resilience & Clinical Workflow (`consultations.integration.test.ts`):**
  - Status gating (`IN_PROGRESS`/`COMPLETED` required, `409` on `BOOKED`), strict cross-doctor & patient isolation (`403`), PII-free summarizer payload verification (`consultationNotes`, `durationMinutes`, `visitDateIst` only), doctor review/edit approval locking (`PENDING_REVIEW` → `REVIEWED`, rejecting regeneration & failed draft approvals), sanitized `audit_logs` checks, and `MockConsultationSummarizer` / simulated timeout (`503` + bounded retry) / clinical safety violation (`502`) proving `consultation_notes.raw_notes` stays 100% intact.

### 1.3 End-to-End Tests (`Playwright` against Live API + Vite + Neon PostgreSQL)
Executed against full running frontend + backend + Neon development PostgreSQL with synthetic seed data (`@clinicflow/e2e`, Desktop Chromium + Mobile Chrome Pixel 5):
- **Auth & Role Isolation:** Registration, path-scoped `HttpOnly` cookies (`cf_access` `/api`, `cf_refresh` `/api/v1/auth`), `0` web storage tokens, CSRF rejection (`403`), token refresh recovery, explicit logout, and cross-role access denial.
- **Patient Journey:** Doctor directory search → `Asia/Kolkata` slot selection → booking → cancellation → slot release verification → concurrent 2-browser booking race (`409 SLOT_CONFLICT` vs `201`) → cross-doctor overlap conflict (`409 PATIENT_APPOINTMENT_OVERLAP`) & adjacent slot booking.
- **Doctor Journey & Consultation/AI Workflow:** Doctor queue → overlapping blocked-period conflict (`409`) → `BOOKED` → `CHECKED_IN` → `IN_PROGRESS` → Consultation Notes persistence → manual AI Summary generation → doctor edit & approval (`Reviewed & Approved`) → reload persistence verification → `COMPLETED` transition.

---

## 2. Lean Development Workflow & Milestone Quality Gate

### Daily Development Cadence (Speed Without Weakening Critical Controls)
- **Targeted Verification First:** Run only targeted tests covering the modified files/modules rather than full suites.
- **Selective Static Checks:** For ordinary edits, run the most relevant check (`typecheck`, `lint`, or `build`) rather than running all three automatically on every edit.
- **No Unnecessary Re-Runs:** Never re-run a passing test without a concrete reason; never spend excessive time chasing flaky E2E timing when targeted verification proves the implementation works (log unresolved issues honestly in [`docs/progress.md`](./progress.md)).
- **Security & Data Integrity Non-Negotiable:** Never sacrifice auth/RBAC/CSRF boundaries, PostgreSQL exclusion constraints, or clinical AI safety guardrails to reduce testing.
- **Honest Reporting:** Only claim checks passed if they actually executed and passed; track the last full run + subsequent changes in [`docs/progress.md`](./progress.md).

### Full Suite Gate (Major Milestones & Pre-Release Only)
- `npm test` runs deterministic unit and Supertest app tests (`vitest.config.ts` across `@clinicflow/shared`, `@clinicflow/api`, and `@clinicflow/web`) without requiring a live PostgreSQL instance.
- `npm run test:integration` executes `apps/api/vitest.integration.config.ts` (`tests/**/*.integration.test.ts`), requiring a live `DATABASE_URL` pointing to PostgreSQL (run automatically in `.github/workflows/ci.yml` against a `postgres:16-alpine` service container after `npm run db:migrate:deploy`).

Reserve the complete multi-suite pass below for major milestone completions, release candidates, or CI PR checks (run once rather than after every routine change):
1. Dependency install via lockfile (`npm ci`).
2. Prisma client generation (`npm run db:generate`) & build (`npm run build`).
3. TypeScript typecheck (`npm run typecheck`) across workspaces.
4. ESLint checks (`npm run lint`).
5. `Vitest` unit + `Supertest` app tests (`npm test`) and PostgreSQL integration/concurrency tests (`npm run test:integration`).
6. `Playwright` E2E suite (`npm --workspace=@clinicflow/e2e run test:e2e`, when user-facing milestone flows change).
