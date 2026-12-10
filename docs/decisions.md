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
| :--- | :--- | :--- |
| **ADR-001** | Workspace layout (`apps/api` + `apps/web` + `packages/shared` + `e2e`) | **Accepted (Milestone 1)** |
| **ADR-002** | Same-site `HttpOnly` cookies + rotating SHA-256 refresh + CSRF | **Accepted (Milestone 2)** |
| **ADR-003** | Dual GiST exclusion constraints (`btree_gist`) on Render Managed PostgreSQL | **Approved in principle (live `btree_gist` verification pending)** |
| **ADR-004** | Deterministic `Asia/Kolkata` (UTC+05:30) date/time helper (no heavy TZ library) | **Accepted (Milestone 3)** |
| **ADR-005** | Patient & Doctor cancellation policy (`UQ-04` resolved, no `NO_SHOW`) | **Accepted (Milestone 4)** |
| **UQ-06, UQ-07, UQ-10..UQ-12** | Remaining client/product questions in [`docs/requirements.md`](./requirements.md#5-unresolved-questions-missing-client-requirements--product-decisions) (`UQ-01`–`UQ-05`, `UQ-08`, `UQ-09` resolved) | Milestones 5–6 |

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

*(Deferred to later milestones: `react-hook-form`, `lucide-react`, and `shadcn/ui` components in Milestone 5; AI provider SDK and `@playwright/test` in Milestones 6–7.)*
