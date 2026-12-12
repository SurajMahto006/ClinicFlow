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
| Browse active doctors | Allowed | Allowed | Allowed *(active public directory only, zero PHI)* |
| View available slots | Allowed | Allowed | Denied (`401` protected) |
| Book appointment | Self only (`patientId` derived from JWT, never trusted from body) | Denied (V1 roles: `PATIENT`, `DOCTOR`) | Denied |
| View appointment / cancel | Own appointments only | Assigned appointments only | Denied |
| Manage doctor schedule / blocks | Denied | Own schedule only | Denied |
| View daily queue / update status | Denied | Own appointments only | Denied |
| Read/write consultation notes | Denied *(per ADR-007 pending owner review)* | Assigned doctor only *(per ADR-006)* | Denied |
| Trigger/review AI summary | Denied | Assigned doctor only (`AI_RATE_LIMIT_MAX` enforced) | Denied |

**Critical Rule:** Actor identity (`userId`, `role`, `patientId`/`doctorId`) is always derived from verified JWT claims on the server—never accepted from request payloads.

---

## 4. Transport, Input, & Infrastructure Controls

- **Security Headers & Cache Isolation:** Backend `Helmet` enforces `defaultSrc: 'none'`, `frameAncestors: 'none'`, `noSniff`, `Referrer-Policy: no-referrer`, and production HSTS; `/api/v1/*` explicitly sends `Cache-Control: no-store, no-cache, must-revalidate, private` (`Pragma: no-cache`, `Expires: 0`) so clinical and auth responses are never cached. Frontend [`apps/web/vercel.json`](../apps/web/vercel.json) enforces HSTS, `X-Frame-Options: DENY`, `nosniff`, `Permissions-Policy`, and strict CSP.
- **CORS:** Strict origin allowlist matching the deployed Vercel frontend origin (`CORS_ORIGIN`). Wildcard `*` with credentials is forbidden; production config rejects `COOKIE_SECURE=false` when `NODE_ENV=production`.
- **Input Validation:** Every request body, query string, and route parameter validated via **Zod** (`.strict()` + bounded strings/arrays) before reaching domain services alongside a `64kb` Express JSON body limit.
- **SQL Injection Defense:** All database queries parameterized via Prisma ORM; any custom SQL in migrations or queries uses parameterized bindings exclusively.
- **Rate Limiting:** Tiered `express-rate-limit` limits:
  - Baseline API rate limit per IP (`RATE_LIMIT_MAX`).
  - Strict limit on auth endpoints (`/auth/*`, `AUTH_RATE_LIMIT_MAX`).
  - Strict per-doctor-user limit on AI summary generation (`/ai-summary/generate`, `AI_RATE_LIMIT_MAX`, keyed by `user:<userId>` when authenticated) to prevent shared-NAT doctor interference and cost abuse.
- **Dependency Audit Snapshot (`npm audit`):** Production dependencies report `1` high-severity transitive Zod advisory (`zod <4.6.6` `GHSA-mrhx-c7xc-m3w5` requiring SemVer major Zod v4, mitigated by `64kb` JSON cap and bounded schemas); Prisma CLI (`@prisma/config`/`deepmerge-ts`/`effect`) and Vitest dev dependencies (`vitest`/`tinypool`) carry dev/CLI advisories not shipped in production HTTP bundles.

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

1. **Manual Invocation:** Only an authenticated doctor assigned to the consultation (`IN_PROGRESS` or `COMPLETED`) may trigger AI summarization (`POST /ai-summary/generate`, protected by CSRF + `createAiSummaryRateLimitMiddleware` returning `429 AI_RATE_LIMIT_EXCEEDED`).
2. **Strict Prompt & Output Guardrails:** Server-side `ConsultationSummarizer` rules and `validateGeneratedSummaryText` explicitly block outputs stating diagnoses or prescriptions/dosages (`AiSafetyViolationError` → `502 BAD_GATEWAY`), empty/oversized outputs, or extrapolating unrecorded facts.
3. **Mandatory Doctor Review:** AI output is labeled `PENDING_REVIEW` until the doctor reviews, edits as needed, and saves an approved summary (`REVIEWED`, locking subsequent regeneration).
4. **Failure Isolation:** Consultation notes are persisted independently; AI timeouts (`AI_REQUEST_TIMEOUT_MS`, bounded 1 transient retry → `503 SERVICE_UNAVAILABLE`), disabled provider (`503`), rate limits, or upstream validation errors preserve `consultation_notes.raw_notes` completely untouched.
5. **Data Minimization & Identifier Scrubbing (`redactClinicalIdentifiers`):** Database patient identifiers (`fullName`, `email`, `phone`, `patientId`) are never included in summarizer inputs, and obvious contact/ID patterns (emails, `10+`-digit phone/national IDs, labeled `Patient Name:` / `MRN:` / `Aadhaar:` / `UHID:` lines) are scrubbed deterministically before `ConsultationSummarizer.summarize(...)` is called (`raw_notes` in PostgreSQL stays untouched). **Residual Risk:** Unstructured clinical prose written by a doctor may still contain untagged personal names or contextual identifiers, so deterministic scrubbing does not guarantee zero-PII certification without dedicated NER and vendor DPA governance.
6. **External Integration Gate:** Production defaults to `AI_PROVIDER=disabled` (and rejects `AI_PROVIDER=mock` when `NODE_ENV=production`). No real external AI provider may be wired without explicit owner approval, DPDP compliance check, and zero-training DPA verification.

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
