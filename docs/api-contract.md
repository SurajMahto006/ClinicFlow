# API Contract Specification — ClinicFlow

> **Base Path:** `/api/v1` (except health probes at `/health` and `/ready`)
> **Format:** JSON (`application/json`), UTF-8
> **Validation:** Zod schemas on all path, query, and body inputs
> **Timestamps:** ISO-8601 UTC strings (`2026-12-10T04:30:00.000Z`) over the wire; clinic dates as `YYYY-MM-DD` in `Asia/Kolkata`.

---

## 1. Standard Conventions

### 1.1 Error Response Envelope
All `4xx` and `5xx` responses return a consistent JSON structure without internal stack traces:

```json
{
  "error": {
    "code": "SLOT_CONFLICT",
    "message": "The requested appointment slot is no longer available.",
    "details": {},
    "requestId": "req_01J..."
  }
}
```

### 1.2 Standard HTTP Status Codes
- `200 OK` — Successful read or state update.
- `201 Created` — Resource created (registration, booking, note/block creation).
- `400 Bad Request` — Malformed JSON or Zod schema validation error (`VALIDATION_ERROR`).
- `401 Unauthorized` — Missing, expired, or invalid JWT.
- `403 Forbidden` — Authenticated user lacks role or resource ownership permission.
- `404 Not Found` — Resource does not exist (or masked for cross-tenant isolation where appropriate).
- `409 Conflict` — Booking slot collision (`SLOT_CONFLICT`), overlapping active patient appointment (`PATIENT_APPOINTMENT_OVERLAP`), overlapping block, or invalid state transition.
- `422 Unprocessable Entity` — Domain rule violation (e.g., outside clinic hours, past start time cancellation).
- `429 Too Many Requests` — Rate limit exceeded (`express-rate-limit`).
- `502 / 503` — Upstream AI provider failure/timeout during manual AI summary generation.

---

## 2. Health Endpoints

| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/health` | Public | Liveness check returning `{ "status": "ok" }`. |
| `GET` | `/ready` | Public | Readiness check verifying PostgreSQL connectivity (`SELECT 1`). |

---

## 3. Authentication Endpoints (`/api/v1/auth`) *(Implemented in Milestone 2)*

*(Transport per ADR-002: same-site `HttpOnly` `cf_access` + rotating `cf_refresh` cookies, `cf_csrf` double-submit CSRF cookie + `X-CSRF-Token` header on unsafe routes, and strict `Origin`/`Referer` validation. No tokens in browser storage.)*

| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/auth/csrf` | Public | Issues/refreshes `cf_csrf` cookie and returns `{ csrfToken }`. |
| `POST` | `/api/v1/auth/register` | Public (auth rate-limited) | Register a new `PATIENT` account (`fullName`, `email`, `password`, optional `phone`). |
| `POST` | `/api/v1/auth/login` | Public (auth rate-limited) | Authenticate Patient or Doctor via email + password (Argon2id verify). |
| `POST` | `/api/v1/auth/logout` | Authenticated + CSRF | Revoke active refresh session family and clear auth cookies. |
| `POST` | `/api/v1/auth/refresh` | Refresh Cookie + CSRF (rate-limited) | Atomically rotate refresh token (`cf_refresh`) and issue fresh access/refresh cookies; revokes family on reuse. |
| `POST` | `/api/v1/auth/change-password` | Authenticated + CSRF | Verify current password, update Argon2id hash, revoke all active user sessions, and clear cookies. |
| `GET` | `/api/v1/auth/me` | Authenticated | Return current active authenticated user identity, role, and profile. |

---

## 4. Doctors & Availability Endpoints (`/api/v1/doctors`) *(Implemented in Milestone 3)*

| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/doctors` | Public | List active clinic doctors (`id`, `fullName`, `specialization`, `qualifications`, `bio`, `isAcceptingBookings`). |
| `GET` | `/api/v1/doctors/:doctorId` | Public | Retrieve single active doctor profile details. |
| `GET` | `/api/v1/doctors/:doctorId/slots?date=YYYY-MM-DD` | Authenticated (`PATIENT` / `DOCTOR`) | Return 30-minute `[)` slots for the specified `Asia/Kolkata` date (within 30-day horizon, 30-minute minimum notice, holiday/exception/weekly/block precedence, and live active appointment exclusions). Returns `availabilityStatus: "live"`. |

---

## 5. Patient Appointment Endpoints (`/api/v1/appointments`) *(Implemented in Milestone 4)*

| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/appointments` | `PATIENT` + CSRF | Book a 30-minute `[)` slot (`doctorId`, `slotStartAt`). Revalidates all rules in DB transaction; returns `201 Created`, `409 Conflict` (`SLOT_CONFLICT` or `PATIENT_APPOINTMENT_OVERLAP`). Same-day non-overlapping and adjacent `[)` slots are permitted. |
| `GET` | `/api/v1/appointments/me` *(alias `/my`)* | `PATIENT` | List authenticated patient's appointments (`scope=upcoming|history|all`, `status`, `page`, `pageSize`). |
| `GET` | `/api/v1/appointments/:appointmentId` | `PATIENT` (owner) / `DOCTOR` (assigned) | Retrieve single appointment details. Enforces ownership isolation. |
| `PATCH` / `POST` | `/api/v1/appointments/:appointmentId/cancel` | `PATIENT` (owner, `BOOKED` before start) / `DOCTOR` (assigned, `BOOKED` or `CHECKED_IN`) + CSRF | Cancel appointment, release time interval, and audit (`APPOINTMENT_CANCELLED`). Returns `422` if patient cancels at/after start time or `409` on invalid status. |

---

## 6. Doctor Schedule Management Endpoints (`/api/v1/doctor/schedule`) *(Implemented in Milestone 3)*

All endpoints strictly require `DOCTOR` role, CSRF protection on unsafe methods, and operate solely on the authenticated doctor's own schedule. Clinic-wide holidays (`doctorId: null`) are returned read-only in `GET` and cannot be modified or deleted by doctors (`403`).

| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/doctor/schedule` | `DOCTOR` | Retrieve weekly hours, clinic-wide & doctor holidays, exceptions, and blocked slots (optional `from`/`to` IST dates). |
| `PUT` | `/api/v1/doctor/schedule/weekly` | `DOCTOR` + CSRF | Replace Mon–Sat weekly working windows (validated within `09:00`–`17:00` `Asia/Kolkata`, non-overlapping). |
| `POST` | `/api/v1/doctor/schedule/holidays` | `DOCTOR` + CSRF | Add a doctor-specific holiday date (`YYYY-MM-DD`). Returns `409` on duplicate date. |
| `DELETE` | `/api/v1/doctor/schedule/holidays/:holidayId` | `DOCTOR` + CSRF | Remove own doctor holiday (`403` if clinic-wide or another doctor's holiday). |
| `POST` | `/api/v1/doctor/schedule/exceptions` | `DOCTOR` + CSRF | Create/update a Mon–Sat date-specific schedule exception (`422` on Sunday). |
| `DELETE` | `/api/v1/doctor/schedule/exceptions/:exceptionId` | `DOCTOR` + CSRF | Remove own schedule exception. |
| `POST` | `/api/v1/doctor/schedule/blocks` | `DOCTOR` + CSRF | Block a time range (`startAt`, `endAt`, `reason`). Fails with `409 BLOCK_CONFLICTS_WITH_APPOINTMENT` if active appointments overlap. |
| `DELETE` | `/api/v1/doctor/schedule/blocks/:blockId` | `DOCTOR` + CSRF | Remove own blocked slot. |

---

## 7. Doctor Queue & Status Transition Endpoints (`/api/v1/doctor/appointments`) *(Implemented in Milestone 4)*

| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/doctor/appointments` | `DOCTOR` | View authenticated doctor's daily queue (`date=YYYY-MM-DD`, defaults to today IST, `status`, `page`, `pageSize`), ordered by `slotStartAt ASC`. |
| `PATCH` | `/api/v1/doctor/appointments/:appointmentId/status` | `DOCTOR` (assigned) + CSRF | Transition status (`BOOKED`→`CHECKED_IN`→`IN_PROGRESS`→`COMPLETED`). |
| `POST` | `/api/v1/doctor/appointments/:appointmentId/check-in` | `DOCTOR` (assigned) + CSRF | Transition `BOOKED` → `CHECKED_IN`. |
| `POST` | `/api/v1/doctor/appointments/:appointmentId/start` | `DOCTOR` (assigned) + CSRF | Transition `CHECKED_IN` → `IN_PROGRESS`. |
| `POST` | `/api/v1/doctor/appointments/:appointmentId/complete` | `DOCTOR` (assigned) + CSRF | Transition `IN_PROGRESS` → `COMPLETED`. |

Invalid transitions (e.g., `BOOKED` → `COMPLETED` directly, or modifying a `CANCELLED` appointment) return `409 Conflict` (`INVALID_STATUS_TRANSITION`).

---

## 8. Consultation Notes & AI Summary Endpoints *(Implemented in Milestone 6)*

| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/doctor/appointments/:appointmentId/consultation` | `DOCTOR` (assigned) | Retrieve consultation notes and AI summary state (`consultationNote`, `aiSummary`, `appointmentStatus`) for an assigned appointment. |
| `PUT` | `/api/v1/doctor/appointments/:appointmentId/notes` | `DOCTOR` (assigned) + CSRF | Create (`201 Created`) or update (`200 OK`) doctor's raw consultation notes (`IN_PROGRESS` or `COMPLETED` appointments only; returns `409 INVALID_APPOINTMENT_STATUS` otherwise). Audited via `CONSULTATION_NOTE_CREATED` / `CONSULTATION_NOTE_UPDATED` without logging clinical text. |
| `POST` | `/api/v1/doctor/appointments/:appointmentId/ai-summary/generate` | `DOCTOR` (assigned, user-scoped rate limit) + CSRF | Manually trigger server-side AI summary generation (`PENDING_REVIEW`) from saved consultation notes. Rejects missing notes (`404`), already reviewed summaries (`409 ALREADY_REVIEWED`), or excessive rate (`429 AI_RATE_LIMIT_EXCEEDED`). Records sanitized failure (`502 AI_PROVIDER_ERROR` / `503 AI_PROVIDER_UNAVAILABLE`) while keeping `rawNotes` untouched. |
| `PUT` | `/api/v1/doctor/appointments/:appointmentId/ai-summary/review` | `DOCTOR` (assigned) + CSRF | Save doctor-edited summary text (`editedSummary`) and mark summary as `REVIEWED` (`reviewedAt`, `reviewedByDoctorId`), rejecting failed drafts (`409 SUMMARY_FAILED`) or re-edits (`409 ALREADY_REVIEWED`). |
