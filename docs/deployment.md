# Deployment Specification — ClinicFlow

> **Approved Targets:**
> - **Frontend:** Vercel (React + Vite static SPA)
> - **Backend:** Render (Node.js + Express + TypeScript Web Service)
> - **Database:** Render Managed PostgreSQL *(intended provider; live `btree_gist` verification pending)*

*(No external services or live deployments may be provisioned without explicit owner approval.)*

---

## 1. Environment Topology

| Environment | Frontend (Vercel) | Backend (Render) | Database (Managed PostgreSQL) | AI Provider |
| :--- | :--- | :--- | :--- | :--- |
| **Local Dev** | Vite dev server (`localhost`) | Express dev server (`localhost`) | Local PostgreSQL / Docker | Disabled / Mock stub |
| **Staging** | Vercel Preview / Staging | Render Staging Web Service | Staging Managed PostgreSQL | Sandbox / Non-PHI synthetic |
| **Production** | Vercel Production | Render Production Web Service | Production Managed PostgreSQL (automated backups + TLS) | Approved provider w/ DPA |

---

## 2. Required Environment Variables (Names Only — Never Store Real Values)

### Backend (`apps/api`)
- `NODE_ENV` (`development` | `test` | `production`)
- `PORT` (provided by Render in production)
- `DATABASE_URL` (Managed PostgreSQL connection string with `sslmode=require` in cloud)
- `CORS_ORIGIN` (Exact Vercel frontend URL)
- `JWT_ISSUER`, `JWT_AUDIENCE`
- `JWT_SIGNING_SECRET` (minimum 32-character random secret for `HS256`)
- `JWT_ACCESS_TTL_SECONDS` (default `900`), `JWT_REFRESH_TTL_SECONDS` (default `604800`)
- `COOKIE_DOMAIN` (omit for host-only cookies with Vercel `/api` rewrites; set `.domain` only if using `app.`/`api.` subdomains)
- `COOKIE_SECURE` (`true` in production HTTPS; `false` allowed in local HTTP dev)
- `AUTH_RATE_LIMIT_WINDOW_MS` (default `900000`), `AUTH_RATE_LIMIT_MAX` (default `15`)
- `LOG_LEVEL` (`info` in production, `debug` locally)
- `RATE_LIMIT_WINDOW_MS` (default `900000`)
- `RATE_LIMIT_MAX` (default `100`)
- `TRUST_PROXY` (`true` on Render behind reverse proxy, `false` locally)
- `AI_PROVIDER` (`disabled` | `stub` | `<approved-provider>`)
- `AI_PROVIDER_API_KEY` (server-side only, optional until AI milestone)
- `AI_REQUEST_TIMEOUT_MS`

### Frontend (`apps/web`)
- `VITE_API_BASE_URL` (Render backend HTTPS URL, or `/api` if proxied via Vercel rewrites)

---

## 3. Infrastructure & Migration Checklist

1. **PostgreSQL Compatibility (`btree_gist`):** Verify the selected Managed PostgreSQL provider permits `CREATE EXTENSION IF NOT EXISTS btree_gist;` for exclusion constraints on `appointments`. (Confirmed supported on standard Render PostgreSQL, Neon, Supabase, RDS; verify before Milestone 2 migration.)
2. **Prisma Migrations:** Run `prisma migrate deploy` during Render release/pre-deploy step before starting the new server revision. Never run `prisma migrate dev` or `prisma db push` in staging/production.
3. **Health Probes:** Configure Render health check path to `GET /health` (liveness) and verify `GET /ready` (DB connectivity) after deployment.
4. **TLS, Same-Site Cookies & Vercel Rewrites (ADR-002):** Prefer configuring Vercel `/api/:path*` rewrites (`vercel.json`) to proxy API traffic to the Render backend (setting `VITE_API_BASE_URL` to `""` or same-origin path in Vercel), keeping browser requests first-party with `SameSite=Lax; HttpOnly; Secure` host-only cookies (`COOKIE_DOMAIN` omitted) and avoiding third-party cookie blocking (`*.vercel.app` vs `*.onrender.com`). Alternatively, host frontend and backend on custom subdomains under one root domain (`app.` and `api.`). Set `COOKIE_SECURE=false` only for local HTTP development (`localhost`).
5. **Email Verification Policy (UQ-09):** Email verification is not a mandatory booking prerequisite in V1 (`users.email_verified_at` is nullable). Enabling mandatory email verification later requires provisioning a transactional email/SMTP provider and webhook/token verification flow (with owner approval).
5. **Backups & Point-in-Time Recovery:** Enable automated daily snapshots and PITR on Managed PostgreSQL before live clinical use.
6. **Security & Compliance Gate:** Do not enable production clinical traffic until the pre-production legal/privacy checklist in [`docs/security-and-privacy.md`](./security-and-privacy.md#8-pre-production-legal--privacy-readiness-gate) is signed off.
