# Deployment Specification — ClinicFlow

> **Approved Targets:**
> - **Frontend:** Vercel (`apps/web`, React + Vite static SPA configured via [`apps/web/vercel.json`](../apps/web/vercel.json))
> - **Backend:** Render (`apps/api`, Node.js + Express + TypeScript Web Service configured via [`render.yaml`](../render.yaml))
> - **Database:** Render Managed PostgreSQL *(intended provider; live `btree_gist` verification pending provisioning)* or Neon PostgreSQL (`btree_gist` & 5 migrations verified live in dev)

*(No external services or live production deployments may be provisioned without explicit owner approval.)*

---

## 1. Environment Topology

| Environment | Frontend (Vercel) | Backend (Render) | Database (Managed PostgreSQL) | AI Provider |
| :--- | :--- | :--- | :--- | :--- |
| **Local Dev** | Vite dev server (`localhost`) | Express dev server (`localhost`) | Local PostgreSQL / Neon Dev | `mock` or `disabled` |
| **Staging** | Vercel Preview / Staging | Render Staging Web Service | Staging Managed PostgreSQL | `disabled` / Synthetic mock |
| **Production** | Vercel Production | Render Production Web Service | Production Managed PostgreSQL (automated snapshots + PITR + TLS) | `disabled` until approved vendor w/ DPA |

---

## 2. Staging & Production Environment Variables (Placeholders Only — Never Store Real Secrets)

### Backend (`apps/api` on Render Web Service)

| Variable | Purpose | Required | Secret | Staging / Production Value (Placeholder / Rule) |
| :--- | :--- | :--- | :--- | :--- |
| `NODE_ENV` | Runtime mode (`COOKIE_SECURE` + `AI_PROVIDER` guardrails) | Yes | No | `production` (both deployed staging & prod) |
| `PORT` | HTTP listen port | Auto (Render) | No | Provided by Render (`4000` locally) |
| `DATABASE_URL` | PostgreSQL runtime connection (pooled `-pooler` in cloud) | Yes | Yes | `postgresql://USER:PASSWORD@POOLER_HOST/STAGING_DB?sslmode=require` |
| `DIRECT_URL` | Direct non-pooled PostgreSQL URL for Prisma migrations | Yes (Prisma CLI) | Yes | `postgresql://USER:PASSWORD@DIRECT_HOST/STAGING_DB?sslmode=require` |
| `CORS_ORIGIN` | Exact allowed frontend origin(s), no trailing slash | Yes | No | `https://YOUR_VERCEL_STAGING_DOMAIN` (comma-separated if multiple) |
| `JWT_SIGNING_SECRET` | HS256 signing key (min 32 random chars) | Yes | Yes | `<RANDOM_32_PLUS_CHAR_SECRET>` (`generateValue: true` in `render.yaml`) |
| `JWT_ISSUER` | Expected JWT `iss` claim | Defaulted | No | `clinicflow-api` |
| `JWT_AUDIENCE` | Expected JWT `aud` claim | Defaulted | No | `clinicflow-web` |
| `JWT_ACCESS_TTL_SECONDS` | Access token cookie lifetime (`60–3600`s) | Defaulted | No | `900` (15 minutes) |
| `JWT_REFRESH_TTL_SECONDS` | Refresh session lifetime (`3600–2592000`s) | Defaulted | No | `604800` (7 days) |
| `COOKIE_DOMAIN` | Optional cookie domain override | Optional (omit) | No | **Omit** for host-only first-party cookies via Vercel `/api` rewrites |
| `COOKIE_SECURE` | Enforces `Secure` flag on cookies | Yes (`true` in prod) | No | `true` (startup rejects `false` when `NODE_ENV=production`) |
| `TRUST_PROXY` | Express `trust proxy` hops for rate limiting/IP logs | Yes (`true` on Render) | No | `true` |
| `LOG_LEVEL` | Pino log verbosity | Defaulted | No | `info` |
| `RATE_LIMIT_WINDOW_MS` | Baseline IP rate-limit window (ms) | Defaulted | No | `900000` (15 min) |
| `RATE_LIMIT_MAX` | Max baseline requests per IP/window | Defaulted | No | `100` |
| `AUTH_RATE_LIMIT_WINDOW_MS` | Auth route rate-limit window (ms) | Defaulted | No | `900000` (15 min) |
| `AUTH_RATE_LIMIT_MAX` | Max auth attempts per IP/window | Defaulted | No | `15` |
| `AI_PROVIDER` | AI adapter mode (`disabled` enforced in `NODE_ENV=production`) | Yes | No | `disabled` (`mock` rejected when `NODE_ENV=production`) |
| `AI_REQUEST_TIMEOUT_MS` | Summarizer timeout budget (`100–60000` ms) | Defaulted | No | `10000` |
| `AI_RATE_LIMIT_WINDOW_MS` | AI route rate-limit window (ms) | Defaulted | No | `900000` (15 min) |
| `AI_RATE_LIMIT_MAX` | Max AI triggers per doctor user/window | Defaulted | No | `30` |

### Frontend (`apps/web` on Vercel)

| Variable | Purpose | Required | Secret | Staging / Production Value |
| :--- | :--- | :--- | :--- | :--- |
| `VITE_API_BASE_URL` | API base prefix (`""` uses same-origin Vercel `/api` rewrite) | Optional (`""`) | No | Leave empty `""` (never expose DB URLs or secrets in `VITE_*` vars) |

---

## 3. Infrastructure, Vercel & Render Configuration Checklist

1. **PostgreSQL Compatibility (`btree_gist`):** Verify the selected Managed PostgreSQL provider permits `CREATE EXTENSION IF NOT EXISTS btree_gist;` before deploying traffic. (`apps/api/prisma/migrations/` executes `20261210000000` → `20261210000004` strictly in timestamp order, installing `btree_gist` inside `20261210000003_milestone4_appointments` prior to creating the `appointments` GiST exclusion constraints. Verified live on Neon dev `neondb` and CI `postgres:16-alpine`; live check on Render/staging Managed PostgreSQL awaits provisioning.)
2. **Prisma Migrations (Pooled vs. Direct):** `apps/api/prisma/schema.prisma` sets `url = env("DATABASE_URL")` and `directUrl = env("DIRECT_URL")`. Run `npm --workspace=@clinicflow/api run db:migrate:deploy` in Render's `preDeployCommand` before starting traffic; never run `prisma migrate dev` or `prisma db push` in staging/production.
3. **Render Backend Runtime (`render.yaml`):**
   - Build: `npm ci --include=dev && npm run db:generate && npm --workspace=@clinicflow/shared run build && npm --workspace=@clinicflow/api run build` (`--include=dev` ensures TypeScript/Prisma CLI install even when `NODE_ENV=production`).
   - Pre-deploy: `npm --workspace=@clinicflow/api run db:migrate:deploy`
   - Start: `npm --workspace=@clinicflow/api run start` (`node dist/server.js`)
   - Node HTTP keep-alive timeouts (`keepAliveTimeout = 65_000`, `headersTimeout = 66_000`) are set above Render's 60s load-balancer idle timeout to avoid `502` races.
   - Configure Render health check path to `GET /health` and verify `GET /ready` (`SELECT 1`) after deploy.
4. **Vercel Frontend & First-Party Cookies (`apps/web/vercel.json` + ADR-002):**
   - Set Vercel Root Directory to `apps/web`; `apps/web/vercel.json` specifies `installCommand` (`cd ../.. && npm ci --include=dev`) and `buildCommand` (`cd ../.. && npm --workspace=@clinicflow/shared run build && npm --workspace=@clinicflow/web run build`) so `@clinicflow/shared` compiles before `vite build`.
   - Replace `CHANGE_ME_RENDER_SERVICE.onrender.com` in [`apps/web/vercel.json`](../apps/web/vercel.json) with the provisioned Render backend hostname so `/api/:path*` rewrites stay first-party (`SameSite=Lax; HttpOnly; Secure`, host-only cookies, `COOKIE_DOMAIN` omitted) and SPA routes fall back to `/index.html`.
   - Ensure Render `CORS_ORIGIN` matches the exact Vercel staging/production origin (`https://...`), because proxied browser requests still forward the frontend `Origin` header. Dynamic Vercel preview branch URLs are rejected unless added to `CORS_ORIGIN`.
   - Security headers (`Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, and strict `Content-Security-Policy`) are declared in `apps/web/vercel.json`.
5. **Email Verification Policy (UQ-09):** Email verification is optional in V1; enabling it later requires explicit owner approval for SMTP/email vendor setup.

---

## 4. Migration, Rollback, Backup & Recovery Procedures

### Staging Database Isolation & Preparation
- **Never reuse dev `neondb` or future production DB for staging.** Provision a dedicated staging PostgreSQL database/branch (`STAGING_DB`) isolated from development and production.
- **Migration & `btree_gist` Verification:** Running `npm --workspace=@clinicflow/api run db:migrate:deploy` against `DIRECT_URL` applies all 5 migrations including `CREATE EXTENSION IF NOT EXISTS btree_gist;`. Confirm with:
  - `npm --workspace=@clinicflow/api exec -- prisma migrate status` (using staging `DIRECT_URL`)
  - Read-only check via `psql "$DIRECT_URL" -c "\dx btree_gist"` (expected: `btree_gist` listed).
- **Seeding Initial Doctor Account (Synthetic / Controlled Staging Only):** From the Render Shell (or locally scoped temporarily to staging `DATABASE_URL` + `DIRECT_URL`, never committed), run:
  `node apps/api/dist/scripts/provisionDoctor.js --name "Dr. Staging Clinician" --email "doctor.staging@example.invalid" --password "<TEMP_STRONG_PASSWORD_MIN_10_CHARS>" --specialization "General Medicine"`
  *(Or `npm --workspace=@clinicflow/api run doctor:provision -- ...`.)*
- **Optional Staging Clinic Holiday CLI:** `node apps/api/dist/scripts/manageClinicHoliday.js add --date YYYY-MM-DD --reason "Staging Holiday"`.
- **Safe Staging-Only Reset (Strictly Prohibited in Production):** If staging test data needs cleanup, verify you are connected **only** to `STAGING_DB` (confirm host/database name is NOT production or dev), pause Render staging traffic, take a quick `pg_dump` if needed, truncate non-migration tables (`TRUNCATE TABLE "ai_summaries", "consultation_notes", "appointments", "audit_logs", "blocked_slots", "holidays", "schedule_exceptions", "doctor_weekly_schedules", "refresh_sessions", "patient_profiles", "doctor_profiles", "users" CASCADE;`), and re-run doctor provisioning. Never run `prisma migrate reset` on production.

### Pre-Migration Snapshot & Forward Deployment
1. Confirm an automated provider snapshot or pre-release logical backup (`pg_dump --format=custom --no-owner "$DIRECT_URL"`) completed before deploying migrations.
2. Run `npm --workspace=@clinicflow/api run db:migrate:deploy` against `DIRECT_URL`.
3. Verify `GET /ready` returns `200 {"status":"ready","checks":{"database":"up"}}`.

### Migration Failure & Safe Rollback Procedure
- **Never run `prisma migrate reset` or drop tables** in production (`appointments`, `consultation_notes`, and `audit_logs` are regulated clinical/audit records).
- **Partial/Failed Migration Triage:** Inspect `npx prisma migrate status` against `DIRECT_URL`; fix the underlying database state manually if needed and record resolution via `npx prisma migrate resolve --rolled-back <migration_name>` or `--applied <migration_name>` before retrying `migrate deploy`.
- **Application Rollback:** Redeploy the previous Render backend commit and Vercel frontend deployment. Keep schema changes additive across N-1 and N versions.
- **Database State Rollback (PITR):** Restore to a new/isolated Managed PostgreSQL instance targeting the timestamp immediately before `preDeployCommand`, verify `btree_gist` and `audit_logs_immutable`, and update `DATABASE_URL` / `DIRECT_URL` only after validation.

### Backup, Retention & Restore Verification Gate
- **Pending Owner Policy (`UQ-12`):** Define concrete clinic **RPO** (Recovery Point Objective) and **RTO** (Recovery Time Objective) SLAs and retention period (automated daily snapshots + WAL PITR) before live patient data ingestion.
- **Unverified Restore Drill Notice:** No automated or manual cloud restore drill has been executed yet against Render Managed PostgreSQL or Neon; schedule and verify an isolated non-production restore drill (`pg_restore` / PITR + `prisma migrate status` + `/ready` + constraint checks) prior to go-live.
- **Security & Compliance Gate:** Do not enable production clinical traffic until [`docs/security-and-privacy.md`](./security-and-privacy.md#8-pre-production-legal--privacy-readiness-gate) is signed off.

---

## 5. Step-by-Step Staging Deployment Runbook

1. **[Owner Action] Confirm Pre-Deployment Authorizations:** Approve Render/Vercel/PostgreSQL provisioning, confirm synthetic-only data usage in staging, and acknowledge `AI_PROVIDER=disabled`.
2. **[Owner Action] Provision Staging PostgreSQL:** Create a dedicated staging PostgreSQL database (Render Managed PostgreSQL or separate Neon staging branch) with TLS (`sslmode=require`) and automated snapshots enabled; obtain staging pooled `DATABASE_URL` and direct `DIRECT_URL`.
3. **[Owner Action] Create Render Staging Web Service:** Import [`render.yaml`](../render.yaml) (or configure identical build/pre-deploy/start/healthCheck settings), initially setting placeholder `CORS_ORIGIN` and secret values (`DATABASE_URL`, `DIRECT_URL`, `JWT_SIGNING_SECRET`, `COOKIE_SECURE=true`, `TRUST_PROXY=true`, `AI_PROVIDER=disabled`).
4. **[Automated via Render] Build & Migrate Backend:** Render runs `buildCommand`, executes `preDeployCommand` (`db:migrate:deploy` creating tables + `btree_gist` constraints), starts `node dist/server.js`, and checks `/health`. Owner checks `https://<render-staging-host>/ready` returns `200`.
5. **[Owner Action] Update Rewrite Destination & Deploy Vercel Staging:** Replace `CHANGE_ME_RENDER_SERVICE.onrender.com` in [`apps/web/vercel.json`](../apps/web/vercel.json) with the actual Render staging hostname, import repository in Vercel with Root Directory `apps/web`, set `VITE_API_BASE_URL=""`, and deploy.
6. **[Owner Action] Connect Final CORS Origin:** Update Render `CORS_ORIGIN` to the exact deployed Vercel staging HTTPS origin (`https://YOUR_VERCEL_STAGING_DOMAIN`), triggering a Render restart so CORS + strict Origin CSRF checks match.
7. **[Owner Action] Provision Initial Synthetic Doctor Account:** In the Render staging shell, run `node apps/api/dist/scripts/provisionDoctor.js --name "..." --email "..." --password "..." --specialization "..."` with synthetic credentials.
8. **[Owner Action] Execute Manual Staging Smoke Checklist (§6):** Walk through every staging smoke test below using synthetic personas only.
9. **[Rollback Action if Needed]:** Revert Vercel to the previous deployment and roll back Render to the prior build (never mutate/reset production DB; for DB rollback use PITR to a timestamp prior to `preDeployCommand`).

---

## 6. Staging Manual Smoke Checklist (Synthetic Data Only)

Run manually in a browser against the deployed Vercel staging URL (`https://...`) after Step 7:

- [ ] **Patient Registration & Login:** Register a synthetic patient (`/register`), confirm redirect to `/patient`, verify devtools shows no auth tokens in `localStorage`/`sessionStorage`, verify `cf_access`/`cf_refresh` cookies are `HttpOnly; Secure; SameSite=Lax`, then test logout + `/login`.
- [ ] **Doctor Login & Weekly Schedule Setup:** Log in at `/doctor/login` with the provisioned synthetic doctor, configure Mon–Sat `09:00–17:00` weekly hours under `/doctor/schedule`, and reload to verify persistence.
- [ ] **Doctor Directory & IST Availability:** Log in as the synthetic patient, browse `/patient/doctors`, open the doctor's availability, verify slots display in `Asia/Kolkata` (`IST`) and Sundays are disabled.
- [ ] **Booking & Cancellation Slot Release:** Book an available 30-minute slot, confirm it disappears from availability, cancel it from `/patient/appointments` before start time, and confirm the slot becomes selectable again.
- [ ] **Doctor Queue & Lifecycle Transitions:** Re-book a slot as patient; log in as doctor, open `/doctor/queue`, verify chronological display, and transition `BOOKED` → `CHECKED_IN` → `IN_PROGRESS`.
- [ ] **Consultation Notes & AI Disabled Behavior:** On `/doctor/appointments/:id`, save synthetic consultation notes, verify notes persist across reload, click **Generate AI summary**, and confirm AI generation stays cleanly disabled (`503 AI_PROVIDER_UNAVAILABLE`, `"AI summary generation is currently disabled."`) while saved consultation notes remain intact; finish lifecycle (`COMPLETED`).
- [ ] **Logout & Session Expiration:** Click **Sign out**, confirm protected `/patient` / `/doctor` routes redirect back to `/login` / `/doctor/login`, and verify `/api/v1/auth/me` returns `401`.
- [ ] **Mobile Responsiveness & Keyboard Nav:** Verify on mobile viewport (~390px) that header opens the mobile navigation drawer cleanly, tables/slots remain usable without clipping, and `Tab` reaches `"Skip to main content"`.
