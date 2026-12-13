# KB.md — ClinicFlow Knowledge Base

> Central project index and single source of truth for navigating **ClinicFlow** documentation.
> Keep this file concise; place detailed specifications in `docs/`. Never store secrets, credentials, tokens, or PII here.

---

## 1. Project Overview

**ClinicFlow** is a production-grade, single-clinic, multi-doctor appointment scheduling, daily queue management, and consultation documentation web application.

- **Status:** Staging Deployed (`1652b95` on `origin/main`); Judge Presentation Readiness Steps 1–2 Complete Locally (Uncommitted)
- **Repository State:** Milestones 1–10 staging configuration (`apps/web/vercel.json` targeting `https://clinicflow-staging-api.onrender.com`, Render staging API, Neon `staging` branch with 5 migrations + `btree_gist`) pushed to `origin/main` (head `1652b95`). Local working tree holds Judge Presentation Readiness Steps 1–2 (UI/UX fixes, `aiEnabled` capability metadata, `provisionDoctor.ts` diagnostics, `seedStagingDemo.ts` pinned-host staging demo seeder, targeted tests, and documentation sync). `.gitignore` excludes `.env*`, `stitch_*.zip`, `debug.log`, and `e2e/test-results/`.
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
| **Deployment** | Vercel (Frontend), Render (Backend), Neon / Render Managed PostgreSQL (`btree_gist` & GiST exclusion constraints verified live on Neon PostgreSQL) |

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

- **Current Milestone:** Judge Presentation Readiness — Step 3 Release Preparation (Steps 1–2 Complete Locally; Uncommitted)
- **Completed Work:**
  - Milestone 0: Created `AGENTS.md`, `KB.md`, and complete `docs/` specification suite.
  - Milestone 1: Configured npm workspaces (`apps/api`, `apps/web`, `packages/shared`, `e2e`), strict TypeScript, ESLint, Express/Pino/Helmet/CORS/rate-limit/Zod backend foundation, Prisma PostgreSQL baseline, `/health` & `/ready`, React/Vite/Tailwind shell, and GitHub Actions CI.
  - Milestone 2: Implemented `users`, `patient_profiles`, `doctor_profiles`, `refresh_sessions`, and append-only `audit_logs` (with PostgreSQL immutability trigger) in Prisma + SQL migration; Argon2id hashing; `jose` JWT access cookies; SHA-256 rotating refresh tokens with atomic concurrency-safe rotation & family-revocation reuse detection; CSRF double-submit + strict Origin checks; RBAC & patient/doctor ownership isolation; controlled doctor provisioning service & CLI (`doctor:provision`); and unit/security + PostgreSQL integration test suites.
  - Milestone 3: Implemented `doctor_weekly_schedules`, `schedule_exceptions`, `holidays` (clinic-wide `doctor_id IS NULL` + doctor-specific partial unique indexes), and `blocked_slots` in Prisma + additive migration; deterministic `Asia/Kolkata` timezone helpers (`ADR-004`); `/api/v1/doctors*` and `/api/v1/doctor/schedule*` endpoints with strict doctor ownership & audit logging; controlled clinic-wide holiday service & CLI (`holiday:add` / `holiday:remove`); and unit + PostgreSQL integration test suites.
  - Milestone 4: Implemented `appointments` Prisma model & migration (`btree_gist`, 30-min `CHECK`, `appointments_doctor_no_active_overlap`, `appointments_patient_no_active_overlap`, `appointments_doctor_slot_active_uq`); PostgreSQL `23P01` mapping to `409 SLOT_CONFLICT` / `PATIENT_APPOINTMENT_OVERLAP`; transactional booking revalidating all scheduling rules; `/api/v1/appointments` & `/api/v1/doctor/appointments` endpoints; resolved `UQ-04` (`ADR-005`); wired live `getActiveDoctorAppointmentIntervals` into availability (`availabilityStatus: "live"`); added active-appointment conflict checks to schedule/block/holiday mutations; and unit + PostgreSQL integration test suites.
  - Milestone 5 & 5.1: Implemented full Patient and Doctor React portals in `apps/web` matching the Google Stitch design system (`clinicflow_design_system.md`), Vite `/api` proxy, same-origin cookie defaults, single-flight `401` refresh + CSRF bootstrapping, React Router role guards, `@clinicflow/e2e` Playwright live suite, and session-cleanup / logout fixes.
  - Milestone 6: Documented safe engineering defaults (`ADR-006`–`ADR-010`); implemented `consultation_notes` (non-blank `CHECK`) & `ai_summaries` (`PENDING_REVIEW`, `REVIEWED`, `FAILED`) in Prisma + migration `20261210000004_milestone6_consultation_notes`; implemented provider-independent `ConsultationSummarizer` (`MockConsultationSummarizer` / `DisabledConsultationSummarizer`), timeout + 1-retry resilience (`502`/`503`), no-diagnosis/no-prescription guardrails, zero-PII prompt minimization, `AI_RATE_LIMIT_MAX` (`429 AI_RATE_LIMIT_EXCEEDED`), Pino clinical field redaction, sanitized audit logging, assigned-doctor-only `/api/v1/doctor/appointments/:appointmentId/consultation|notes|ai-summary/generate|ai-summary/review` routes, and doctor `ConsultationWorkspaceCard` UI on `AppointmentDetailsPage`.
  - Milestone 7: Hardened API cache isolation (`Cache-Control: no-store` on `/api/v1/*`), per-doctor AI rate-limit keying, Prisma `P1001`/`P2024` → `503 DATABASE_UNAVAILABLE` masking, `COOKIE_SECURE=false` rejection in `production`, Render keep-alive (`65s`/`66s`) & fatal shutdown handlers, `bookAppointment` `FOR SHARE` row lock fix eliminating concurrent `P2028` timeouts, WCAG 2.2 AA Skip-to-main-content + `--color-outline` `#5f5c56` contrast + session-expired TanStack Query cache purge, `apps/api` `start` script, [`apps/web/vercel.json`](./apps/web/vercel.json), [`render.yaml`](./render.yaml), backup/PITR/rollback docs, and expanded regression/E2E tests.
  - Milestone 8: Confirmed `npm audit fix --dry-run` offers zero non-major patches (`zod@3.25.76` / `prisma@6.19.3` / `vitest@3.2.7`); enforced `AI_PROVIDER=disabled` production default/guard; added Vercel monorepo `installCommand`/`buildCommand`; split web routes via `React.lazy` + `manualChunks`; added deterministic `redactClinicalIdentifiers` + documented residual free-text risk honestly; and documented migration/PITR recovery steps (`restore drill` pending).
  - Milestone 9: Hardened [`render.yaml`](./render.yaml) & [`apps/web/vercel.json`](./apps/web/vercel.json) (`--include=dev` install flags for monorepo builds), authored complete staging env-var matrix, isolated staging DB prep/reset/`provisionDoctor` instructions, 9-step staging deployment runbook, and 8-item manual synthetic smoke checklist in [`docs/deployment.md`](./docs/deployment.md).
  - Milestone 10 (Staging Deployment): Applied all 5 Prisma migrations + `btree_gist` to isolated Neon `staging` branch; deployed Render backend (`https://clinicflow-staging-api.onrender.com`, `AI_PROVIDER=disabled`) and Vercel frontend (`https://clinicflow-web-gamma.vercel.app`) via `1652b95` ([`apps/web/vercel.json`](./apps/web/vercel.json)).
  - Judge Presentation Readiness (Steps 1–2, Local): Fixed 10-char password placeholders, `ProfilePage` password visibility & `aria-describedby`, accurate AI-disabled staging notice (`GET /api/v1` `aiEnabled` + `ConsultationWorkspaceCard`), daily queue date-clearing & `"Today"` reset, schedule exception/holiday/block/weekly validation, dashboard retry & appointment links, mobile booking CTA, `provisionDoctor.ts` field-level validation output, and `seedStagingDemo.ts` (pinned to `ep-muddy-cake-bdnn8sx8.c-8.us-east-2.aws.neon.tech`, transactional, idempotent across multi-day reruns).
- **Verification Status (Lean Workflow — Full Baseline Kept in [`docs/progress.md`](./docs/progress.md#3-verification-record--remaining-blockers)):**
  - **Last Full Baseline (`2026-12-12`, Milestone 7):** Neon `neondb` (**5 migrations** deployed, `npm run test:integration` **16/16**, live Playwright E2E **6/6**); local `npm test` **82/82**, `typecheck`, `lint`, and `build` all exited `0`.
  - **Judge Readiness Targeted Checks (`2026-12-13`, Steps 1–3):** API `app.test.ts` (**14/14**) & `stagingDemoSeed.unit.test.ts` (**10/10** with pinned-host + conflict-aware multi-day rerun simulation); Web `foundation.test.ts` (**7/7**), `auth.test.tsx` (**8/8**), `doctorPortal.test.tsx` (**5/5**), `patientPortal.test.tsx` (**5/5**); workspace `typecheck`, `lint`, and `build` (`shared`, `api`, `web`) all exited `0`.
  - **GitHub Actions CI Verified (Pre-Milestone 5 `origin/main`):** `2a87194a42b46f7173623072066556e65892191c` (`https://github.com/SurajMahto006/ClinicFlow/actions/runs/48483017253`, `success`).
- **Pending Work & Owner Approval Gates:**
  - **Client Policy & Legal Confirmations (`ADR-006`–`ADR-010`):** External AI provider selection & zero-training DPA, cross-doctor note visibility (`UQ-06`), patient summary visibility (`UQ-07`), email/SMS notifications (`UQ-10`), legal retention/consent policy & DPAs (`UQ-12`), plus SemVer-major `npm audit` upgrade review (`zod`, `prisma`, `vitest`).
  - **Judge Presentation Deployment:** Commit & push Steps 1–3 changes to `origin/main`, verify Vercel/Render redeploy + `CORS_ORIGIN`, execute `seed:staging -- --confirm-staging` against Neon `staging`, and complete live staging smoke verification.
- **Key Unresolved Questions:** See [`docs/requirements.md`](./docs/requirements.md#5-unresolved-questions-missing-client-requirements--product-decisions) and [`docs/decisions.md`](./docs/decisions.md#3-pending-decisions-summary).
- **Next Planned Task:** Obtain owner authorization to commit & push release-ready changes to `origin/main`, confirm Render & Vercel staging auto-deploys, run `seedStagingDemo.ts` against `ep-muddy-cake-bdnn8sx8.c-8.us-east-2.aws.neon.tech`, and verify the live demo flows on `https://clinicflow-web-gamma.vercel.app`.
