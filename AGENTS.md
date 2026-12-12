# AGENTS.md — ClinicFlow Operating Instructions

This document defines mandatory, permanent operating instructions for all AI coding agents and engineering sessions working in the **ClinicFlow** repository.

---

## 1. Mandatory Session Startup

1. **Read `AGENTS.md` and `KB.md` before starting any task.**
2. Check `docs/progress.md` and `docs/decisions.md` to confirm the current milestone, active constraints, and approved architecture decisions.
3. Inspect existing files and `git status` before making any edits.

---

## 2. Core Engineering & Safety Rules

1. **Read before acting:** Read `AGENTS.md` and `KB.md` before each task, and inspect existing files before editing.
2. **Preserve existing work:** Never overwrite, revert, or delete existing work without explicit owner approval.
3. **Respect approved architecture:** Never change the approved technology stack, data model principles, or architectural boundaries silently. Any change requires an explicit proposal and an update to `docs/decisions.md`.
4. **Minimal dependencies:** Never install unnecessary dependencies. Install only dependencies approved for the active milestone.
5. **No invented requirements:** Never invent client requirements, clinical workflows, or unapproved product features. Separate **Confirmed Requirements**, **Engineering Assumptions**, and **Unresolved Questions** in documentation and design proposals.
6. **Test integrity:** Never disable, skip, weaken, or mock away failing tests to hide failures.
7. **Evidence-based verification:** Never claim a feature, build, migration, or test suite works without having executed that check and observed actual output.
8. **Lean verification workflow (development speed priority):**
   - Run **targeted tests only** for changed files or features during active implementation.
   - For ordinary changes, prefer running only the relevant `typecheck`, `lint`, or `build` check rather than automatically running all three every time.
   - Do **not** run full unit, PostgreSQL integration, and Playwright E2E suites after every change; reserve full multi-suite verification for major milestones or pre-release checks (ideally once).
   - Never re-run an already-passing test without a specific reason, and do not sink excessive time debugging flaky E2E runs when targeted verification confirms the implementation works—record any unresolved issues honestly.
   - Record the **last successful full test run** and subsequent targeted changes in `docs/progress.md`.
   - Prioritize implementing remaining work over repeated audits, while never sacrificing security, data integrity, or critical functionality.
9. **Explain decisions:** Clearly explain important engineering decisions, trade-offs, and risks in your summary and record them in `docs/decisions.md`.
10. **Small, reviewable milestones:** Work in small, self-contained milestones. Do not jump ahead across milestones without approval.
11. **Ask before high-impact actions:** Always ask for explicit owner confirmation before:
    - Destructive file, Git, or database operations (e.g., `reset`, `drop`, force-push).
    - Provisioning or using paid services.
    - Connecting live external integrations (e.g., AI providers, email/SMS providers, managed cloud deployments).
    - Deploying to staging or production environments.
12. **Keep documentation synchronized:** Update `KB.md` and the relevant `docs/*.md` files whenever approved decisions, schemas, API contracts, security controls, or implementation details change.
13. **Synthetic data only:** Never use real patient data, real clinical records, or PII in development, seed scripts, fixtures, or automated tests.

---

## 3. Approved Technology Constraints

All implementations must adhere strictly to the approved stack documented in `KB.md` and `docs/architecture.md`:

- **Frontend:** React, TypeScript, Vite, Tailwind CSS, shadcn/ui, React Router, TanStack Query, React Hook Form, Zod, Lucide React.
- **Backend:** Node.js, TypeScript, Express.js, Prisma ORM, PostgreSQL, Argon2id, `jose` (JWT), Helmet, `express-rate-limit`, Pino.
- **Testing:** Vitest, Supertest, Playwright.
- **Deployment Targets:** Vercel (frontend), Render (backend), Managed PostgreSQL.

Do not introduce alternative ORMs, state management libraries, CSS frameworks, auth libraries, or test runners without owner approval.

---

## 4. Non-Negotiable Domain & Security Invariants

Agents must never violate these invariants in any milestone:

- **Timezone & Operating Hours:** Clinic operates Monday–Saturday, 09:00–17:00 `Asia/Kolkata`. Appointment duration is 30 minutes.
- **Database-Enforced Slot Integrity:** Only one active appointment may exist per doctor slot. Concurrency protection must be enforced at the PostgreSQL level (constraints + transactions), returning HTTP `409` on booking conflicts. Cancelled appointments release their slots.
- **Timestamps:** Store all timestamps as PostgreSQL `TIMESTAMPTZ` (UTC stored, converted/rendered explicitly for `Asia/Kolkata` where clinic-local scheduling rules apply).
- **Appointment Lifecycle:** Active states are `BOOKED`, `CHECKED_IN`, `IN_PROGRESS`, `COMPLETED`. Cancellation is a separate transition permitted only before the appointment start time.
- **Authorization & Isolation:**
  - Patients may access only their own appointments and profile data.
  - Doctors may access only authorized schedules and clinical records assigned to them (pending explicit confirmation of any cross-doctor visibility rules).
- **AI Safety:**
  - AI summaries are manually triggered by authorized doctors only.
  - Doctors must review and edit AI-generated summaries before finalizing.
  - AI must never diagnose or prescribe and must never fabricate missing clinical details.
  - Original consultation notes must remain intact if AI generation fails or times out.
  - AI integration must be server-side behind a provider-independent interface.
- **Secrets & Hygiene:** Never commit `.env` files, API keys, JWT signing secrets, database URLs, tokens, or PII to Git or documentation.

---

## 5. Documentation Maintenance Checklist

When completing any milestone or architectural change:

1. Update `docs/progress.md` with completed work, verification results, and next steps.
2. Update `docs/decisions.md` for any new or revised ADR (Architecture Decision Record).
3. Update `docs/database-design.md`, `docs/api-contract.md`, `docs/security-and-privacy.md`, or `docs/testing-strategy.md` if affected.
4. Keep `KB.md` accurate and concise as the top-level index.
