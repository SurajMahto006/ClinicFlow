# Security and Privacy Specification — ClinicFlow

---

## 1. Security Posture & Threat Priorities

ClinicFlow handles personal identity data and clinical consultation records. Security controls are mandatory across every milestone, not an end-of-project add-on.

Primary threat vectors addressed:
1. **Broken Object-Level Authorization (BOLA/IDOR):** Patients accessing another patient's appointments/notes, or unauthorized users accessing doctor clinical endpoints.
2. **Double-Booking & Race Conditions:** Concurrent booking requests bypassing naive application checks.
3. **Credential Compromise:** Weak password hashing, credential stuffing, or insecure JWT handling.
4. **AI Data Leakage & Clinical Hallucination:** Uncontrolled prompts, automatic AI execution, AI diagnosing/prescribing, or note corruption on AI errors.
5. **Sensitive Data Exposure:** PII/clinical text leaked into server logs, error payloads, or Git commits.

---

## 2. Authentication & Session Security

- **Password Hashing:** **Argon2id** (`argon2` npm package: `memoryCost: 19456`, `timeCost: 2`, `parallelism: 1`) plus dummy-hash timing guard on missing-email logins. Plaintext passwords are never logged, stored, or returned.
- **JWT Handling:** **`jose`** library using explicit `HS256` algorithm allowlist, strict `iss`, `aud`, `exp`, `iat`, `sub`, `role`, and `sid` verification.
- **Session Lifecycle (ADR-002 Implemented):** Short-lived `HttpOnly` access JWT cookie (`cf_access`, 15m default) + opaque rotating `HttpOnly` refresh cookie (`cf_refresh`, SHA-256 hashed in PostgreSQL `refresh_sessions`, scoped `Path=/api/v1/auth`). Atomic rotation detects token replay and revokes the entire `family_id`. Logout, password change, and user deactivation revoke active sessions immediately (enforced on both refresh and `authenticate` middleware).
- **CSRF & Origin Protection:** `SameSite=Lax` cookies + strict `Origin`/`Referer` allowlist verification on unsafe methods + double-submit `cf_csrf` / `X-CSRF-Token` validation. No auth tokens are ever stored in `localStorage` or `sessionStorage`.
- **Brute-Force Protection:** Dedicated stricter `express-rate-limit` policy on `/api/v1/auth/*` (`AUTH_RATE_LIMIT_MAX`), plus failed-login audit logging.

---

## 3. Authorization & Data Isolation Matrix

| Resource / Action | Patient | Doctor | Unauthenticated |
| :--- | :--- | :--- | :--- |
| Browse active doctors | Allowed (or Auth-only, TBD) | Allowed | Pending UQ |
| View available slots | Allowed | Allowed | Denied |
| Book appointment | Self only (`patientId` derived from JWT, never trusted from body) | Denied (unless UQ-02 adds front-desk) | Denied |
| View appointment / cancel | Own appointments only | Assigned appointments only | Denied |
| Manage doctor schedule / blocks | Denied | Own schedule only | Denied |
| View daily queue / update status | Denied | Own appointments only | Denied |
| Read/write consultation notes | Denied *(pending UQ-07 for summary view)* | Assigned doctor only *(pending UQ-06)* | Denied |
| Trigger/review AI summary | Denied | Assigned doctor only | Denied |

**Critical Rule:** Actor identity (`userId`, `role`, `patientId`/`doctorId`) is always derived from verified JWT claims on the server—never accepted from request payloads.

---

## 4. Transport, Input, & Infrastructure Controls

- **Security Headers:** `Helmet` configured with strict defaults (HSTS in production, `X-Content-Type-Options: nosniff`, `X-Frame-Options` / CSP).
- **CORS:** Strict origin allowlist matching the deployed Vercel frontend origin (`CORS_ORIGIN`). Wildcard `*` with credentials is forbidden.
- **Input Validation:** Every request body, query string, and route parameter validated via **Zod** before reaching domain services. Unknown fields stripped (`strict()` or explicit schemas).
- **SQL Injection Defense:** All database queries parameterized via Prisma ORM; any custom SQL in migrations or queries uses parameterized bindings exclusively.
- **Rate Limiting:** Tiered `express-rate-limit` limits:
  - Baseline API rate limit per IP.
  - Strict limit on auth endpoints (`/auth/login`, `/auth/register`).
  - Strict limit on AI summary generation (`/ai-summary/generate`) to prevent cost/compute abuse.

---

## 5. Logging, Redaction, & Audit Trail

- **Application Logs (Pino):**
  - Structured JSON logs with `requestId`, HTTP method, route, status code, and latency.
  - Explicit Pino `redact` paths for `req.headers.authorization`, `req.headers.cookie`, `password`, `passwordHash`, `token`, `rawNotes`, `generatedSummary`, `editedSummary`.
  - **Clinical consultation text and PII must never be written to application logs.**
- **Audit Logs (`audit_logs` table):**
  - Append-only records of sensitive events: authentication outcomes, appointment bookings/cancellations, queue status changes, consultation note mutations, AI summary requests, and doctor summary reviews.
  - Stores actor ID, role, action, target resource ID, timestamp (`TIMESTAMPTZ`), and minimal non-PHI metadata.

---

## 6. AI Privacy & Clinical Safety Controls

1. **Manual Invocation:** Only an authenticated doctor assigned to the consultation may trigger AI summarization.
2. **Strict Prompt Boundaries:** Server-side prompt explicitly forbids diagnosing conditions, recommending medications/treatments, or extrapolating unrecorded facts.
3. **Mandatory Doctor Review:** AI output is labeled `PENDING_REVIEW` until the doctor reviews, edits as needed, and saves an approved summary.
4. **Failure Isolation:** Consultation notes are persisted independently; AI timeouts, rate limits, or upstream errors cannot alter or delete consultation notes.
5. **Provider-Independent Interface & Data Minimization:** Send only minimal de-identified consultation note text required for summarization—never send patient names, emails, phone numbers, DOBs, or database IDs to external AI APIs.
6. **External Integration Gate:** No real external AI provider may be wired without explicit owner approval and data-processing/privacy verification.

---

## 7. Secret Management & Development Data Hygiene

- **Zero Secrets in Git:** `.env` files, private keys, database credentials, and API keys are strictly `.gitignore`d. Only `.env.example` (with placeholder names, never real values) is committed.
- **Startup Validation:** Backend validates all required environment variables at startup using Zod and fails fast if critical secrets are missing or weak.
- **Synthetic Data Only:** Development seeds, test fixtures, and manual QA must exclusively use synthetic placeholder personas (e.g., `patient.test@example.invalid`).

---

## 8. Pre-Production Legal & Privacy Readiness Gate

Before ClinicFlow processes any real patient data or launches for live clinical operations:
1. Confirm applicable healthcare/data-protection jurisdiction and regulatory obligations (e.g., India Digital Personal Data Protection Act, 2023; clinical record retention rules — **UQ-12**).
2. Implement explicit patient privacy notice & consent capture at registration if required.
3. Finalize data retention, archival, and patient data access/erasure procedures consistent with clinical recordkeeping laws.
4. Review and sign Data Processing Agreements (DPAs) with Managed PostgreSQL, Render, Vercel, and any chosen AI provider (ensuring zero training on clinical prompts).
