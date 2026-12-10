# System Architecture — ClinicFlow

---

## 1. Architectural Overview

ClinicFlow follows a **decoupled client–server web architecture** with strict server-side enforcement of business rules, database-level concurrency control, and a provider-independent AI integration boundary.

```
+-----------------------------------+
|  Browser (Patient / Doctor SPA)   |
|  React + Vite + TS + Tailwind     |
|  Hosted on Vercel                 |
+-----------------+-----------------+
                  | HTTPS (JSON REST + Auth Cookies/Bearer)
                  v
+-----------------------------------+
|  API Server (Express + TypeScript)|
|  Hosted on Render                 |
|  - Helmet, CORS, Rate Limiting    |
|  - Pino Structured Logging        |
|  - Zod Request Validation         |
|  - jose JWT Auth + RBAC           |
|  - Domain Services & Transactions |
+--------+-----------------+--------+
         |                 |
         | Prisma ORM      | HTTPS (Server-side only)
         v                 v
+-----------------+  +------------------------------+
| Managed         |  | AI Provider Adapter          |
| PostgreSQL      |  | (Provider-independent iface) |
| - TIMESTAMPTZ   |  | - Disabled/Mock in dev/tests |
| - Exclusion /   |  | - Timeout & failure isolated |
|   Partial Uniq  |  +------------------------------+
| - Audit Logs    |
+-----------------+
```

---

## 2. Repository Structure (Implemented in Milestone 1)

*(Approved via ADR-001 in [`docs/decisions.md`](./decisions.md))*

A single Git repository managed via npm workspaces (`apps/*`, `packages/*`, `e2e`) with cleanly separated packages for frontend, backend, shared contracts/constants, and E2E tests:

```text
ClinicFlow/
├── .github/workflows/ci.yml     # GitHub Actions CI (npm ci, build, typecheck, lint, tests, PG integration)
├── AGENTS.md
├── KB.md
├── docs/                        # Engineering & product documentation
├── packages/
│   └── shared/                  # @clinicflow/shared — confirmed clinic constants & API contracts
├── apps/
│   ├── web/                     # React + Vite + TypeScript SPA (Vercel)
│   │   ├── src/
│   │   │   ├── app/             # Router, layouts, foundation page (features added in M5)
│   │   │   ├── config/          # Zod-validated VITE_* env config
│   │   │   └── lib/             # Typed API client & TanStack Query client
│   │   └── tests/               # Unit tests (Vitest)
│   └── api/                     # Express + TypeScript + Prisma API (Render)
│       ├── prisma/
│       │   ├── schema.prisma
│       │   └── migrations/
│       ├── src/
│       │   ├── config/          # Env validation (Zod)
│       │   ├── db/              # Prisma client lifecycle & PostgreSQL readiness check
│       │   ├── middleware/      # Request ID, Pino HTTP, Helmet, CORS, rate-limit, 404
│       │   ├── routes/          # /health, /ready, and /api/v1 router
│       │   ├── lib/             # Redacting Pino logger & centralized error handler
│       │   └── app.ts / server.ts
│       └── tests/               # Unit, Supertest app tests, and PostgreSQL integration tests
└── e2e/                         # @clinicflow/e2e — reserved for Playwright end-to-end tests
```

---

## 3. Frontend Architecture (`apps/web`)

- **Framework & Build:** React + TypeScript bundled with Vite.
- **Styling & Accessibility:** Tailwind CSS + shadcn/ui (Radix-based accessible primitives) + Lucide React icons. All interactive flows must support keyboard navigation, visible focus states, WCAG-compliant contrast, and responsive layouts (mobile booking for patients, desktop/tablet daily queue for doctors).
- **Routing:** React Router with protected route guards separated by role (`PATIENT`, `DOCTOR`, plus `ADMIN` if confirmed).
- **Server State:** TanStack Query for caching, background revalidation, optimistic/invalidated cache updates after bookings, cancellations, and queue status transitions.
- **Forms & Validation:** React Hook Form + Zod resolvers sharing validation expectations with backend error shapes.
- **Timezone Handling:** Clinic operates strictly in `Asia/Kolkata`. The UI renders appointment dates/slots explicitly in `Asia/Kolkata` (labeling `IST` / `Asia/Kolkata`) rather than silently shifting to the user's browser timezone.

---

## 4. Backend Architecture (`apps/api`)

### 4.1 Layered Module Pattern
Each backend domain module (`auth`, `doctors`, `schedules`, `appointments`, `consultations`, `ai-summary`, `audit`) follows a strict boundary:

1. **Router:** Express route definitions + auth/RBAC/rate-limit middleware.
2. **Controller / Validator:** Parses request body/params/query with Zod schemas; extracts authenticated actor context; maps domain results/errors to HTTP responses.
3. **Service:** Pure business rules, state-transition enforcement, transaction orchestration, and audit log emission.
4. **Repository / Prisma:** Parameterized database queries and PostgreSQL transaction execution.

### 4.2 Core Middleware Pipeline
1. Request ID assignment & **Pino** structured HTTP logging (with sensitive field redaction).
2. **Helmet** security headers.
3. Strict **CORS** allowlist (configured to the Vercel frontend origin).
4. JSON body parser with conservative size limits.
5. **express-rate-limit** (global baseline + stricter limits on `/auth/*` and `/ai-summary` endpoints).
6. Authentication (`jose` JWT verification) & role/ownership authorization middleware.
7. Centralized error handler returning standardized JSON error envelopes without stack traces in production.

---

## 5. Scheduling & Concurrency Architecture

- **Timezone Boundary:** Business rules evaluate day-of-week (Monday–Saturday) and operating hours (`09:00`–`17:00`) in `Asia/Kolkata`. Every 30-minute slot has deterministic `startAt` and `endAt` instants stored as PostgreSQL `TIMESTAMPTZ` (UTC).
- **Availability Computation:** Available slots for a doctor on a clinic date are derived dynamically from:
  1. Clinic operating window (`09:00–17:00` Mon–Sat `Asia/Kolkata`),
  2. Doctor's recurring schedule rules,
  3. Clinic/doctor holidays and schedule exceptions,
  4. Doctor blocked slots,
  5. Existing active appointments (`BOOKED`, `CHECKED_IN`, `IN_PROGRESS`, `COMPLETED`).
- **Atomic Booking:** Creating an appointment executes inside a PostgreSQL transaction that verifies doctor active status, slot validity against schedule/blocks/holidays, and inserts the appointment row. PostgreSQL uniqueness/exclusion constraints guarantee at most one active appointment per `(doctor_id, slot_start_at)`, translating constraint violations (`23505` / `23P01`) into HTTP `409 Conflict`.

---

## 6. AI Summary Integration Architecture

The AI subsystem is isolated behind a server-side interface (`ConsultationSummarizer`):

```typescript
interface ConsultationSummarizer {
  summarize(input: {
    consultationNotes: string;
    appointmentContext?: { durationMinutes: number; visitDateIst: string };
  }): Promise<{ summaryText: string; modelIdentifier: string }>;
}
```

### Design Invariants
1. **Manual Trigger Only:** Invoked solely via an explicit doctor action on an authorized consultation.
2. **Provider Independence:** Concrete providers (e.g., external LLM adapter or deterministic test stub) implement `ConsultationSummarizer`. No provider SDK leaks into routes or domain services.
3. **Note Immutability on AI Failure:** Consultation notes are saved independently before/separate from AI calls. If the provider times out, rejects, or fails validation, the error is surfaced safely and the original notes remain untouched.
4. **Non-Diagnostic Guardrails:** System prompts enforce strictly observational summarization of provided notes—explicitly forbidding diagnoses, prescriptions, medical advice, or fabrication of unrecorded facts.
5. **Doctor Review Workflow:** Generated text is stored as a `DRAFT` AI summary requiring the doctor to review, optionally edit, and explicitly save/approve before marking the summary `REVIEWED`.
