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
│   │   │   ├── app/             # Router definitions & global providers
│   │   │   ├── components/      # Reusable UI primitives, PortalLayout, StatusBadge, Dialogs
│   │   │   ├── config/          # Zod-validated VITE_* env config (same-origin default '')
│   │   │   ├── features/        # Domain modules: auth, patient, doctor
│   │   │   └── lib/             # API client (CSRF + single-flight refresh), TanStack Query, IST timezone
│   │   └── tests/               # Vitest + React Testing Library suites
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

- **Framework & Build:** React 19 + TypeScript bundled with Vite (`server.proxy` forwards `/api`, `/health`, `/ready` to `:4000` in development).
- **Styling & Accessibility:** Tailwind CSS v4 (`@theme` tokens matching the Stitch healthcare SaaS design system: warm ivory `#F5F4EE`, crisp `#FFFFFF` panels, `#EFECE3` cream containers, `#161616` minimalist black pill navigation/CTAs, subtle healthcare blue `#1A4D8F`/`#E8F0FE` booking accents, `Red Hat Display` / `Instrument Sans` / `Red Hat Mono`), Radix Dialog/Slot primitives, and Lucide React icons. Supports keyboard navigation, visible focus states, WCAG-compliant contrast, mobile slide-over drawer navigation, and loading/empty/error/unauthorized states.
- **Routing:** React Router (`appRoutes`) with `RequireRole` (`PATIENT` vs `DOCTOR`) and `PublicOnlyRoute` guards (`/login`, `/doctor/login`, `/register`, `/patient/*`, `/doctor/*`).
- **Transport & Auth Security (`ADR-002`):** Same-origin `/api` requests with `credentials: 'include'`, `GET /api/v1/auth/csrf` token bootstrap (`X-CSRF-Token`), single-flight `POST /api/v1/auth/refresh` mutex across concurrent `401` responses, zero web-storage token persistence, and session-expiry notification.
- **Server State & Forms:** TanStack Query (`patientKeys`, `doctorKeys`, `authKeys`) invalidating slots and appointments on booking/cancellation/transitions, paired with React Hook Form + `@clinicflow/shared` Zod resolvers.
- **Timezone Handling:** Clinic operates strictly in `Asia/Kolkata`. `apps/web/src/lib/timezone.ts` computes calendar dates, 30-day horizon dates, 12-hour IST labels, and `+05:30` ISO timestamps explicitly in `Asia/Kolkata` independent of the user's browser timezone.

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

## 6. AI Summary Integration Architecture *(Implemented in Milestone 6)*

The AI subsystem is isolated behind a server-side, provider-independent interface (`ConsultationSummarizer` in `apps/api/src/modules/ai-summary/aiSummary.service.ts`):

```typescript
interface ConsultationSummarizer {
  readonly providerName: string;
  summarize(input: {
    consultationNotes: string;
    appointmentContext?: { durationMinutes: number; visitDateIst: string };
  }): Promise<{ summaryText: string; modelIdentifier: string }>;
}
```

### Design Invariants & Runtime Controls
1. **Manual Trigger Only:** Invoked solely via an explicit authenticated doctor request (`POST /api/v1/doctor/appointments/:appointmentId/ai-summary/generate`) gated by `createAiSummaryRateLimitMiddleware` (`429 AI_RATE_LIMIT_EXCEEDED`).
2. **Provider Independence:** Concrete providers (`MockConsultationSummarizer` default in Milestone 6, `DisabledConsultationSummarizer` when `AI_PROVIDER=disabled`, or a future approved external LLM adapter) implement `ConsultationSummarizer`. No provider SDK leaks into routes or domain services.
3. **Timeout, Bounded Retry & Note Immutability on AI Failure:** Consultation notes are saved independently (`consultation_notes.raw_notes`) before AI calls. Requests run under a configurable timeout (`AI_REQUEST_TIMEOUT_MS`) with at most 1 retry for transient/timeout failures (never retrying safety, validation, or disabled errors). Failures persist `FAILED` metadata + `AI_SUMMARY_FAILED` audit logs, return `502 BAD_GATEWAY` or `503 SERVICE_UNAVAILABLE`, and leave `raw_notes` untouched.
4. **Non-Diagnostic Guardrails & PII Minimization:** Prompts receive only `consultationNotes`, `durationMinutes`, and `visitDateIst` (`Asia/Kolkata`)—never patient names, emails, phones, or database IDs. Output validation rejects empty/oversized responses and blocks diagnostic or prescription patterns (`AiSafetyViolationError`).
5. **Doctor Review Workflow:** Generated text is stored as `PENDING_REVIEW` and rendered in `ConsultationWorkspaceCard` (`AppointmentDetailsPage.tsx`) so the attending doctor must review, optionally edit, and explicitly approve (`PUT /ai-summary/review`) before marking it `REVIEWED` (locking subsequent AI regeneration).
