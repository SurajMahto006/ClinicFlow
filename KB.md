# KB.md — ClinicFlow Knowledge Base

> Central project index and single source of truth for navigating **ClinicFlow** documentation.
> Keep this file concise; place detailed specifications in `docs/`. Never store secrets, credentials, tokens, or PII here.

---

## 1. Project Overview

**ClinicFlow** is a production-grade, single-clinic, multi-doctor appointment scheduling, daily queue management, and consultation documentation web application.

- **Status:** Milestone 4 Complete & CI-Verified on PostgreSQL 16 (Render Managed PostgreSQL Verification Pending)
- **Repository State:** Milestones 1–4 implemented and pushed to `origin/main` (`SurajMahto006/ClinicFlow`); GitHub Actions CI (`postgres:16-alpine`) verified all 4 migrations, `btree_gist`, and 14/14 integration tests. Frontend booking/queue UI (`Milestone 5`), consultation notes, and AI features (`Milestone 6`) are not yet implemented.
- **Primary Reference Rules:** See [`AGENTS.md`](./AGENTS.md) before every session.

---

## 2. Client Requirements Summary

### Patient Capabilities
- Register and log in securely.
- Browse clinic doctors.
- View available 30-minute appointment slots.
- Book appointments.
- View appointment history.
- Cancel eligible appointments (prior to appointment start).

### Doctor Capabilities
- Log in securely.
- Manage their own schedule (including holidays, blocked slots, and schedule exceptions).
- View daily appointment queue.
- Check patients in and update appointment statuses.
- Record consultation notes.
- Manually request AI-generated consultation summaries, then review and edit them.

Full specification: [`docs/requirements.md`](./docs/requirements.md)

---

## 3. Approved Technology Stack

| Layer | Approved Technologies |
| :--- | :--- |
| **Frontend** | React, TypeScript, Vite, Tailwind CSS, shadcn/ui, React Router, TanStack Query, React Hook Form, Zod, Lucide React |
| **Backend** | Node.js, TypeScript, Express.js, Prisma ORM, PostgreSQL, Argon2id, `jose` (JWT), Helmet, `express-rate-limit`, Pino |
| **Testing** | Vitest, Supertest, Playwright |
| **Deployment** | Vercel (Frontend), Render (Backend), Render Managed PostgreSQL *(intended DB provider; live `btree_gist` verification pending)* |

---

## 4. Core Business Rules

- **Operating Hours & Booking Window:** Monday–Saturday, 09:00–17:00 (`Asia/Kolkata`); 30-day advance booking horizon; 30-minute minimum booking notice.
- **Slot Duration:** Fixed 30-minute appointments (`[)` half-open intervals permitting adjacent bookings).
- **Schedules:** Each doctor maintains an independent schedule supporting clinic-wide and doctor-specific holidays, blocked slots, and schedule exceptions.
- **Concurrency & Conflicts:** Only one active appointment per doctor slot, and no overlapping active appointments per patient (multiple non-overlapping/adjacent same-day bookings across doctors are allowed); cancelled appointments release their intervals; conflicts return HTTP `409` (`SLOT_CONFLICT` / `PATIENT_APPOINTMENT_OVERLAP`).
- **Database Guarantees:** Booking integrity enforced in PostgreSQL via constraints and transactions; all timestamps stored as `TIMESTAMPTZ`.
- **Lifecycle:**
  - Active states: `BOOKED` → `CHECKED_IN` → `IN_PROGRESS` → `COMPLETED`.
  - Cancellation is a separate transition permitted only before the appointment start time.

---

## 5. Architecture & Database Overview

- **Architecture:** Decoupled SPA frontend (Vercel) communicating over HTTPS JSON REST APIs with a TypeScript/Express backend (Render) backed by Managed PostgreSQL via Prisma ORM. AI summary generation sits behind a server-side, provider-independent adapter interface.
  - Details: [`docs/architecture.md`](./docs/architecture.md)
- **Database:** PostgreSQL with `TIMESTAMPTZ` columns, relational models for users/roles, doctor profiles, schedule rules/exceptions/holidays, appointments (with dual `btree_gist` GiST exclusion constraints preventing doctor and patient interval overlaps), consultation notes, AI summary drafts/reviews, and immutable audit logs.
  - Details: [`docs/database-design.md`](./docs/database-design.md)
- **API Contract:** Versioned REST endpoints (`/api/v1/...`) with Zod request validation, JWT auth, role-based access control, standardized error envelopes, and `409 Conflict` semantics.
  - Details: [`docs/api-contract.md`](./docs/api-contract.md)

---

## 6. Security & AI Governance Summary

- Strong authentication (Argon2id + `jose` JWT) and strict RBAC (patient record isolation; doctor access scoped to authorized clinical records).
- Input validation (Zod), Helmet security headers, `express-rate-limit`, structured Pino logging (PII-redacted), and audit logs.
- Server-side, provider-independent AI integration: manual trigger by doctor only, mandatory doctor review/edit, no diagnosis/prescribing, no fabrication, original notes preserved on failure.
- Synthetic data only during development; formal privacy, legal, and compliance review required before any real patient data or live clinical use.
- Details: [`docs/security-and-privacy.md`](./docs/security-and-privacy.md)

---

## 7. Documentation Index

| Document | Purpose |
| :--- | :--- |
| [`AGENTS.md`](./AGENTS.md) | Permanent operating rules for all coding sessions |
| [`docs/requirements.md`](./docs/requirements.md) | Confirmed requirements, constraints, assumptions, and open client questions |
| [`docs/architecture.md`](./docs/architecture.md) | System boundaries, repo structure, component layers, and AI adapter architecture |
| [`docs/database-design.md`](./docs/database-design.md) | Relational schema design, slot-uniqueness constraints, transactions, and retention |
| [`docs/api-contract.md`](./docs/api-contract.md) | REST endpoints, auth flows, validation, status transitions, and error contracts |
| [`docs/security-and-privacy.md`](./docs/security-and-privacy.md) | Threat model, auth/RBAC, AI guardrails, audit logging, and compliance readiness |
| [`docs/testing-strategy.md`](./docs/testing-strategy.md) | Unit, integration, concurrency, and E2E testing plan (Vitest, Supertest, Playwright) |
| [`docs/deployment.md`](./docs/deployment.md) | Vercel, Render, and Managed PostgreSQL deployment topology, env vars, and CI/CD |
| [`docs/decisions.md`](./docs/decisions.md) | Architecture Decision Records (ADRs) and recommended Milestone 1 dependencies |
| [`docs/progress.md`](./docs/progress.md) | Milestone tracker, completed work, pending tasks, and next planned action |

---

## 8. Current Project Status

- **Current Milestone:** Milestone 4 — Appointment Booking, Concurrency Control & Queue Lifecycle (Complete & Verified in GitHub Actions CI)
- **Completed Work:**
  - Milestone 0: Created `AGENTS.md`, `KB.md`, and complete `docs/` specification suite.
  - Milestone 1: Configured npm workspaces (`apps/api`, `apps/web`, `packages/shared`, `e2e`), strict TypeScript, ESLint, Express/Pino/Helmet/CORS/rate-limit/Zod backend foundation, Prisma PostgreSQL baseline, `/health` & `/ready`, React/Vite/Tailwind shell, and GitHub Actions CI.
  - Milestone 2: Implemented `users`, `patient_profiles`, `doctor_profiles`, `refresh_sessions`, and append-only `audit_logs` (with PostgreSQL immutability trigger) in Prisma + SQL migration; Argon2id hashing; `jose` JWT access cookies; SHA-256 rotating refresh tokens with atomic concurrency-safe rotation & family-revocation reuse detection; CSRF double-submit + strict Origin checks; RBAC & patient/doctor ownership isolation; controlled doctor provisioning service & CLI (`doctor:provision`); and unit/security + PostgreSQL integration test suites.
  - Milestone 3: Implemented `doctor_weekly_schedules`, `schedule_exceptions`, `holidays` (clinic-wide `doctor_id IS NULL` + doctor-specific partial unique indexes), and `blocked_slots` in Prisma + additive migration; deterministic `Asia/Kolkata` timezone helpers (`ADR-004`); `/api/v1/doctors*` and `/api/v1/doctor/schedule*` endpoints with strict doctor ownership & audit logging; controlled clinic-wide holiday service & CLI (`holiday:add` / `holiday:remove`); and unit + PostgreSQL integration test suites.
  - Milestone 4: Implemented `appointments` Prisma model & migration (`btree_gist`, 30-min `CHECK`, `appointments_doctor_no_active_overlap`, `appointments_patient_no_active_overlap`, `appointments_doctor_slot_active_uq`); PostgreSQL `23P01` mapping to `409 SLOT_CONFLICT` / `PATIENT_APPOINTMENT_OVERLAP`; transactional booking revalidating all scheduling rules; `/api/v1/appointments` & `/api/v1/doctor/appointments` endpoints; resolved `UQ-04` (`ADR-005`: patient cancels `BOOKED` before start, doctor cancels `BOOKED`/`CHECKED_IN`); wired live `getActiveDoctorAppointmentIntervals` into availability (`availabilityStatus: "live"`); added active-appointment conflict checks to schedule/block/holiday mutations; and unit + PostgreSQL integration test suites.
- **Verification Status:**
  - **Verified locally:** `prisma validate`, `npm run db:generate`, `npm run build`, `npm run typecheck`, `npm run lint`, and `npm test` (**59/59** unit & security tests across `shared`, `api`, `web`), plus compiled API smoke tests.
  - **Git & GitHub Actions CI Verified:**
    - **Verified Commit:** `2a87194a42b46f7173623072066556e65892191c` (pushed to `origin/main` on `SurajMahto006/ClinicFlow`).
    - **CI Run:** `https://github.com/SurajMahto006/ClinicFlow/actions/runs/48483017253` (`completed` / `success`).
    - **Migrations & `btree_gist`:** `prisma migrate deploy` applied all 4 migrations in order (`20261210000000` through `20261210000003`) against CI `postgres:16-alpine`; `CREATE EXTENSION IF NOT EXISTS btree_gist;` and both GiST exclusion constraints succeeded and enforced overlaps in CI logs.
    - **Integration Tests:** `npm run test:integration` passed **14/14** tests across 4 files (`appointments.integration.test.ts`: 3, `scheduling.integration.test.ts`: 4, `auth.integration.test.ts`: 5, `db.integration.test.ts`: 2).
- **Pending Work & Blockers:**
  - **Render Managed PostgreSQL Not Yet Verified:** CI verification ran against ephemeral `postgres:16-alpine`; live `prisma migrate deploy` and `CREATE EXTENSION IF NOT EXISTS btree_gist;` verification on the target **Render Managed PostgreSQL** instance remain pending until cloud infrastructure is provisioned.
  - Remaining client decisions (`UQ-06`, `UQ-07`, `UQ-10`–`UQ-12`) prior to Milestones 5–6.
- **Key Unresolved Questions:** See [`docs/requirements.md`](./docs/requirements.md#5-unresolved-questions-missing-client-requirements--product-decisions) and [`docs/decisions.md`](./docs/decisions.md#3-pending-decisions-summary).
- **Next Planned Task:** Upon authorization, begin **Milestone 5: Frontend Foundation & Core Patient/Doctor Portals** (and verify Render Managed PostgreSQL + `btree_gist` once cloud DB is provisioned).
