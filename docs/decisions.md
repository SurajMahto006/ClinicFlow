# Architecture Decision Records (ADRs) — ClinicFlow

> Records confirmed decisions, proposed architectural choices awaiting approval, and milestone dependency plans.

---

## 1. Confirmed Decisions (From Approved Project Brief)

| ID | Decision | Rationale & Constraints | Status |
| :--- | :--- | :--- | :--- |
| **ADR-C01** | **Approved Stack Selection** | React + Vite + TS + Tailwind + shadcn/ui + React Router + TanStack Query + RHF + Zod + Lucide; Node + Express + TS + Prisma + PostgreSQL + Argon2id + `jose` + Helmet + `express-rate-limit` + Pino; Vitest + Supertest + Playwright; Vercel + Render + Managed PostgreSQL. | **Confirmed** |
| **ADR-C02** | **Clinic Timezone & Slot Rules** | Mon–Sat, 09:00–17:00 `Asia/Kolkata`, 30-min slots; all DB timestamps stored as `TIMESTAMPTZ`. | **Confirmed** |
| **ADR-C03** | **PostgreSQL-Level Double-Booking & Patient Overlap Prevention** | Enforce single active appointment per doctor slot AND no overlapping active appointments per patient via dual PostgreSQL GiST exclusion constraints (`btree_gist`, `[)` half-open ranges, `WHERE status <> 'CANCELLED'`) and transactions; return HTTP `409` (`SLOT_CONFLICT` / `PATIENT_APPOINTMENT_OVERLAP`); no per-day patient cap; cancelled appointments release intervals. | **Confirmed** |
| **ADR-C04** | **Appointment Lifecycle Separation** | Active states `BOOKED`, `CHECKED_IN`, `IN_PROGRESS`, `COMPLETED`; cancellation is a separate transition allowed only before appointment start. | **Confirmed** |
| **ADR-C05** | **AI Clinical Safety & Provider Independence** | Manual doctor trigger only, mandatory doctor review/edit, no diagnosis/prescriptions, no fabrication, notes immutable on AI failure, server-side provider-independent adapter. | **Confirmed** |

---

## 2. Proposed Decisions (Pending Owner Approval)

### ADR-001: Repository Layout & Package Manager
- **Status:** Accepted (Implemented in Milestone 1)
- **Decision:** Single repository with npm workspaces (`apps/api`, `apps/web`, `packages/shared`, `e2e`) and root `package-lock.json`.
- **Why:** Keeps frontend, backend, shared domain constants/contracts (`@clinicflow/shared`), and Playwright E2E workspace synchronized in atomic commits while allowing independent Vercel and Render deployments.
- **Note:** Uses Node `process.loadEnvFile` (Node 20.12+/24) for local `.env` loading instead of adding an extra `dotenv` dependency, and ESLint v9 flat config with `typescript-eslint` (`no-explicit-any: error`).

### ADR-002: JWT Transport & Refresh Strategy (`jose`)
- **Status:** Accepted (Implemented in Milestone 2)
- **Decision (Vercel + Render):**
  - **Same-Site `HttpOnly` Cookies (`cf_access` + rotating `cf_refresh`)** paired with **same-site routing**:
    - *Production:* Custom subdomains under one root domain (`app.<domain>` on Vercel, `api.<domain>` on Render) OR **Vercel `/api` rewrites** (`/api/:path*` → Render) keeping browser requests first-party and cookies host-only.
    - *Preview / Staging:* Vercel `/api` rewrites to avoid third-party cookie blocking (`*.vercel.app` vs `*.onrender.com`).
    - *Local Dev:* `localhost:5173` → `localhost:4000` (same-site `SameSite=Lax`, `COOKIE_SECURE=false` in dev HTTP).
  - **CSRF Defense:** `SameSite=Lax` + strict `Origin`/`Referer` validation against `CORS_ORIGIN` + double-submit CSRF cookie/header (`cf_csrf` / `X-CSRF-Token`).
  - **Token Lifecycle:** Short-lived `jose` HS256 Access JWT (15 min default) + opaque rotating Refresh Token (SHA-256 hashed in `refresh_sessions`, scoped `Path=/api/v1/auth`) with atomic conditional rotation (`updateMany WHERE revoked_at IS NULL`), family-wide revocation on reuse detection, and immediate revocation on logout, password change, or user deactivation. No tokens are stored in `localStorage` or `sessionStorage`.

### ADR-003: PostgreSQL Slot & Patient Overlap Enforcement Mechanism
- **Status:** Approved in principle (live `btree_gist` verification on Render Managed PostgreSQL pending)
- **Target Database Provider:** Render Managed PostgreSQL (Render docs confirm `btree_gist` support on PostgreSQL 13+; live instance check required before Milestone 4 migration).
- **Approved Design:** Use PostgreSQL `btree_gist` extension with two partial GiST exclusion constraints on `appointments` (applied via custom SQL in the Milestone 4 Prisma migration):
  1. `appointments_doctor_no_active_overlap`: `EXCLUDE USING gist (doctor_id WITH =, tstzrange(slot_start_at, slot_end_at, '[)') WITH &&) WHERE (status <> 'CANCELLED')` (plus partial unique index on `(doctor_id, slot_start_at) WHERE status <> 'CANCELLED'`).
  2. `appointments_patient_no_active_overlap`: `EXCLUDE USING gist (patient_id WITH =, tstzrange(slot_start_at, slot_end_at, '[)') WITH &&) WHERE (status <> 'CANCELLED')`.
- **Why:** Prevents both doctor double-booking and overlapping active appointments for the same patient across any doctors—even under concurrent requests—while allowing adjacent `[)` slots and multiple non-overlapping same-day bookings (no `(patient_id, clinic_date)` limit). Maps constraint violations (`23P01`) cleanly to HTTP `409` (`SLOT_CONFLICT` vs `PATIENT_APPOINTMENT_OVERLAP`).
- **Fallback (if live `btree_gist` check fails on provisioned tier):** Enforce partial unique indexes on `(doctor_id, slot_start_at) WHERE status <> 'CANCELLED'` and `(patient_id, slot_start_at) WHERE status <> 'CANCELLED'` + `CHECK` locking `slot_start_at` to exact 30-min boundaries in `Asia/Kolkata` + `SERIALIZABLE` / row-locked overlap validation.

### ADR-004: Timezone Date/Time Calculation Library
- **Status:** Accepted (Implemented in Milestone 3)
- **Decision:** Implemented zero-dependency deterministic `Asia/Kolkata` (`UTC+05:30`, fixed offset with no DST) conversion helpers in `apps/api/src/lib/timezone.ts`, storing instants as PostgreSQL `TIMESTAMPTZ`, clinic calendar dates as `DATE`, and weekly/exception schedule boundaries as `TIME(0)`.

### ADR-005: Approved Cancellation & Lifecycle Policy (`UQ-04` Resolved)
- **Status:** Accepted (Implemented in Milestone 4)
- **Decision:**
  - Active lifecycle transitions strictly follow `BOOKED` → `CHECKED_IN` → `IN_PROGRESS` → `COMPLETED` (no `NO_SHOW` or unapproved states).
  - Cancellation is a separate transition to `CANCELLED`:
    - **Patients:** May cancel only their own `BOOKED` appointments strictly before `slot_start_at` (`now < slot_start_at`).
    - **Doctors:** May cancel their assigned `BOOKED` or `CHECKED_IN` appointments.
    - Neither role may cancel `IN_PROGRESS`, `COMPLETED`, or `CANCELLED` appointments (`409 INVALID_STATUS_TRANSITION`).
  - Every cancellation is written atomically to `audit_logs` (`APPOINTMENT_CANCELLED` with actor, role, appointment ID, and previous status).

---

## 3. Pending Decisions Summary

| ID | Topic | Blocking Milestone |
|:--- | :--- | :--- |
| **ADR-001** | Workspace layout (`apps/api` + `apps/web` + `packages/shared` + `e2e`) | **Accepted (Milestone 1)** |
| **ADR-002** | Same-site `HttpOnly` cookies + rotating SHA-256 refresh + CSRF | **Accepted (Milestone 2)** |
| **ADR-003** | Dual GiST exclusion constraints (`btree_gist`) on Render Managed PostgreSQL | **Approved in principle (live `btree_gist` verification pending)** |
| **ADR-004** | Deterministic `Asia/Kolkata` (UTC+05:30) date/time helper (no heavy TZ library) | **Accepted (Milestone 3)** |
| **ADR-005** | Patient & Doctor cancellation policy (`UQ-04` resolved, no `NO_SHOW`) | **Accepted (Milestone 4)** |
| **UQ-06, UQ-07, UQ-10..UQ-12** | Remaining client/product questions in [`docs/requirements.md`](./requirements.md#5-unresolved-questions-missing-client-requirements--product-decisions) (`UQ-01`–`UQ-05`, `UQ-08`, `UQ-09` resolved) | Milestones 5–6 |

---

## 4. Milestone 6 Decisions — Consultation Notes & AI Summary Workflow

### ADR-006: UQ-06 Doctor Clinical Access — Per-Doctor Scoping Default

**Status:** Accepted (Engineering default, pending owner approval for expansion)

**Decision:** A doctor can view, create, and edit consultation notes and AI summaries **only** for appointments assigned to them (`appointments.doctor_id` matches the authenticated doctor's `doctor_profiles.id`). Cross-doctor visibility of prior clinic notes is **not** implemented in Milestone 6.

**Rationale:**
- Aligns with AGENTS.md invariant: "Doctors may access only authorized schedules and clinical records assigned to them."
- Safest default from a privacy and authorization standpoint.
- Reversible: cross-doctor access can be added later with explicit owner approval and a new authorization model.

**Owner approval required:** Any cross-doctor note/summary visibility (e.g., follow-up doctor viewing a prior doctor's notes).

---

### ADR-007: UQ-07 Patient Visibility — Doctor-Internal Only Default

**Status:** Accepted (Engineering default, pending owner approval for expansion)

**Decision:** Consultation notes and AI summaries are **doctor-internal only**. Patients cannot view, access, or retrieve consultation notes or AI summaries through any API endpoint in Milestone 6.

**Rationale:**
- Safest privacy default — clinical documentation remains strictly between care providers.
- No patient-facing endpoints are created for notes or summaries.
- Reversible: patient summary visibility can be added later with explicit owner approval, consent capture, and privacy review.

**Owner approval required:** Any patient visibility of consultation summaries (e.g., in patient appointment history).

---

### ADR-008: UQ-10 Notifications — Out of Scope for v1

**Status:** Accepted (Engineering default)

**Decision:** No email/SMS notifications (booking confirmation, cancellation, reminders) are implemented in Milestone 6. The consultation notes and AI summary workflow operates entirely within the application.

**Rationale:**
- No external SMTP/transactional email provider is required, avoiding integration complexity and secret management.
- Aligns with UQ-10 remaining unresolved — notifications are blocked pending client decision.

**Owner approval required:** Adding any notification channel (email/SMS/push) would require external provider setup and explicit approval.

---

### ADR-009: UQ-11 AI Summary Format — Structured Sections Default

**Status:** Accepted (Engineering default)

**Decision:** AI consultation summaries follow a structured three-section format: **Chief Complaint / Discussion / Follow-up Plan**. The "reviewed" state is triggered when the doctor explicitly saves/approves the edited summary via `PUT /api/v1/doctor/appointments/:appointmentId/ai-summary/review`.

**Rationale:**
- Structured sections provide clear clinical utility while remaining simple to implement.
- Manual doctor approval trigger satisfies AGENTS.md AI Safety invariant: "Doctors must review and edit AI-generated summaries before finalizing."
- Reversible: prompt structure and section definitions can be refined later without schema changes.

**Owner approval required:** None for the default structure; prompt refinement does not require approval unless clinical safety boundaries change.

---

### ADR-010: UQ-12 Compliance & Retention — India DPDP Default, No Hard Deletion

**Status:** Accepted (Engineering default, pending owner approval for exact retention)

**Decision:** Default jurisdiction is **India DPDP Act 2023** (clinic operates in `Asia/Kolkata`). Clinical records (`consultation_notes`, `ai_summaries`) and `audit_logs` are **never hard-deleted** — appointments use soft status transitions (`CANCELLED`), audit logs are immutable via PostgreSQL trigger, and clinical records are retained until an explicit retention policy is confirmed. Identifier minimization: structured patient PII (name, email, phone, database IDs) is omitted and `redactClinicalIdentifiers` scrubs obvious email/phone/ID patterns before AI summarization, though untagged identifiers inside free-text doctor notes remain a residual risk until NER/DPA review before external AI enablement.

**Rationale:**
- No hard deletion prevents accidental data loss and supports audit requirements.
- Immutable audit logs satisfy AGENTS.md invariant.
- Data minimization protects patient privacy during AI generation.
- Reversible: retention periods can be finalized once UQ-12 is confirmed.

**Owner approval required:** Exact retention periods, jurisdictional confirmation, patient consent capture, and DPA review before live clinical deployment.


---

## 4. Installed Dependencies by Milestone

### Milestone 1 Installed Dependencies
- **Root (`devDependencies`):** `typescript`, `eslint`, `@eslint/js`, `typescript-eslint` (strict TypeScript + `no-explicit-any` linting).
- **`packages/shared`:** `zod` (runtime schema contracts), `vitest` (dev/test).
- **`apps/api` (runtime):** `@clinicflow/shared`, `@prisma/client`, `express`, `cors`, `helmet`, `express-rate-limit`, `pino`, `pino-http`, `zod`.
- **`apps/api` (dev/test):** `prisma`, `tsx`, `vitest`, `supertest`, `@types/express`, `@types/cors`, `@types/supertest`.
- **`apps/web` (runtime):** `@clinicflow/shared`, `react`, `react-dom`, `react-router-dom`, `@tanstack/react-query`, `zod`.
- **`apps/web` (dev/test):** `vite`, `@vitejs/plugin-react`, `tailwindcss`, `@tailwindcss/vite`, `@types/react`, `@types/react-dom`, `vitest`.

### Milestone 2 Installed Dependencies
- **`apps/api` (runtime):** `argon2` (Argon2id password hashing), `jose` (HS256 JWT access token signing/verification).

### Milestone 5 & 5.1 Installed Dependencies
- **`apps/web`:** `react-hook-form`, `@hookform/resolvers`, `lucide-react`, `clsx`, `tailwind-merge`, `@radix-ui/react-dialog`, `@radix-ui/react-slot`, `@testing-library/react`, `@testing-library/jest-dom`, `@testing-library/user-event`, `jsdom`.
- **`e2e` (`@clinicflow/e2e`):** `@playwright/test`.

### Milestone 6 Dependencies
- Zero new packages installed: Milestone 6 implements `MockConsultationSummarizer` and `DisabledConsultationSummarizer` behind the server-side `ConsultationSummarizer` interface (`AI_PROVIDER=mock|disabled`); an external LLM SDK remains deferred until explicit owner approval of an AI vendor and DPA.
