# Requirements Specification — ClinicFlow

> This document separates **Confirmed Requirements** from **Engineering Assumptions** and **Unresolved Questions**. No unconfirmed product features may be implemented without owner approval.

---

## 1. Confirmed Functional Requirements

### 1.1 Scope
ClinicFlow is a **single-clinic, multiple-doctor** appointment scheduling, daily queue management, and consultation documentation system.

### 1.2 Patient Capabilities
- **Registration & Authentication:** Patients can register an account and log in securely.
- **Doctor Discovery:** Patients can browse doctors available at the clinic.
- **Slot Availability:** Patients can view available 30-minute appointment slots per doctor.
- **Appointment Booking:** Patients can book an available slot.
- **Appointment History:** Patients can view their own past and upcoming appointments.
- **Cancellation:** Patients can cancel eligible appointments before the appointment start time.

### 1.3 Doctor Capabilities
- **Authentication:** Doctors can log in securely.
- **Schedule Management:** Doctors can manage their independent schedule, including holidays, blocked slots, and schedule exceptions.
- **Daily Queue:** Doctors can view their daily appointment queue.
- **Patient Check-In & Status Progression:** Doctors can check patients in and update appointment statuses through the defined lifecycle.
- **Consultation Notes:** Doctors can record consultation notes for appointments.
- **AI Consultation Summaries:**
  - Doctors can manually request an AI-generated summary of a consultation.
  - Doctors must be able to review and edit the generated summary.

---

## 2. Confirmed Business Rules

| ID | Rule |
| :--- | :--- |
| **BR-01** | Clinic operating hours are **Monday–Saturday, 09:00–17:00**, timezone **`Asia/Kolkata`**. |
| **BR-02** | Standard appointment slot duration is **30 minutes**. |
| **BR-03** | Each doctor maintains an **independent schedule** within clinic operating constraints. |
| **BR-04** | Schedules must support **clinic-wide and doctor-specific holidays**, **blocked slots**, and **schedule exceptions**. |
| **BR-05** | **Only one active appointment** may exist for a given doctor and time slot. |
| **BR-06** | **Cancelled appointments release their slots** so they become available for rebooking (unless blocked/holiday/past). |
| **BR-07** | Booking conflicts (double-booking or unavailable slot race conditions) must return **HTTP 409 Conflict**. |
| **BR-08** | Booking integrity must be enforced at the **PostgreSQL level** using appropriate constraints and transactions. |
| **BR-09** | All timestamps must be stored using PostgreSQL **`TIMESTAMPTZ`**. |
| **BR-10** | Appointment cancellation is permitted **only before the appointment start time**. |
| **BR-11** | Active appointment states are: `BOOKED`, `CHECKED_IN`, `IN_PROGRESS`, `COMPLETED`. |
| **BR-12** | Cancellation is modeled and executed as a **separate transition** (distinct from normal forward progression). |
| **BR-13** | **No overlapping appointments per patient:** A patient may book multiple active appointments on the same clinic day (including across different doctors and adjacent `[)` slots), provided their time intervals do not overlap. Overlapping active appointments for the same patient are rejected with **HTTP 409** (`PATIENT_APPOINTMENT_OVERLAP`), enforced at the PostgreSQL level; cancelled appointments release their time interval. |
| **BR-14** | **Booking Window & Notice:** Patients may view/book available slots up to **30 days** in advance (in `Asia/Kolkata`), subject to a **30-minute** minimum booking notice before `slot_start_at`. |

---

## 3. Confirmed AI, Health Data, Security & Quality Requirements

### 3.1 AI & Health Data Rules
- **Manual Trigger:** AI summaries are generated only when manually triggered by an authorized doctor.
- **Human-in-the-Loop:** Doctors must review and edit AI-generated summaries before finalization/approval.
- **Clinical Safety Boundaries:** AI must **never diagnose** and **never prescribe**.
- **Factuality:** AI must **not fabricate missing information**; absent clinical details must remain omitted or explicitly unstated.
- **Resilience:** Original consultation notes must remain unchanged if AI generation fails, errors, or times out.
- **Provider Independence:** AI integration must reside strictly server-side behind a provider-independent interface.
- **Synthetic Dev Data:** Only synthetic data may be used during development and testing.
- **Compliance Gate:** Privacy, security, and applicable legal obligations must be assessed before handling real patient data or enabling a live clinical deployment.

### 3.2 Security & Reliability Requirements
- Strong authentication and role-based authorization.
- Strict patient record isolation (patients cannot view or modify other patients' data).
- Doctor access restricted to authorized clinical records.
- Comprehensive server-side and client-side input validation.
- Password hashing using **Argon2id**.
- JWT handling via **`jose`**.
- Rate limiting (`express-rate-limit`) and HTTP security headers (`Helmet`).
- Structured audit logging for sensitive actions.
- Secure secret management; zero credentials, tokens, or PII in Git.
- Appropriate privacy controls and data retention policies.
- Accessible, responsive UI ready for production operational use.

---

## 4. Engineering Assumptions (Pending Confirmation)

These assumptions are reasonable engineering defaults for documentation only and **must be confirmed before implementation**:

- **EA-01:** Clinic slots align to fixed 30-minute clock boundaries (`09:00`, `09:30`, ..., `16:30`, ending at `17:00` `Asia/Kolkata`), yielding up to 16 slots per full operating day.
- **EA-02:** Self-registration creates `PATIENT` accounts only; `DOCTOR` (and any `ADMIN` if approved) accounts are provisioned via controlled onboarding rather than open public signup.
- **EA-03:** Forward status progression follows `BOOKED` → `CHECKED_IN` → `IN_PROGRESS` → `COMPLETED`, and cancellation transitions an eligible `BOOKED` appointment (and potentially `CHECKED_IN`? — see UQ-04) to `CANCELLED` before start time.
- **EA-04:** Patient profiles include minimum required demographic/contact fields needed for scheduling (full name, email, optional phone/DOB pending client confirmation).
- **EA-05:** AI summaries are stored as a distinct draft/reviewed artifact linked to the consultation note rather than overwriting the doctor's raw note.

---

## 5. Unresolved Questions (Missing Client Requirements & Product Decisions)

These gaps must be clarified with the client/owner before implementing the affected milestones:

| ID | Category | Question | Impact |
| :--- | :--- | :--- | :--- |
| **UQ-01** | Roles & Onboarding | **Resolved (M2):** Controlled clinic administration process (`provisionDoctor` service & `doctor:provision` CLI; expandable to authenticated admin API later). No public doctor or admin signup. | Auth, RBAC, Provisioning |
| **UQ-02** | Roles & Operations | **Resolved (M2):** V1 roles are strictly `PATIENT` and `DOCTOR`; no receptionist/front-desk role in V1. Doctors manage scheduling and queue. | RBAC & Daily Queue UI |
| **UQ-03** | Scheduling | **Resolved:** Maximum advance booking horizon is **30 days**; minimum booking notice before slot start is **30 minutes**. | Slot Availability & Booking Validation |
| **UQ-04** | Lifecycle & Cancellation | **Resolved (M4):** Patients may cancel only `BOOKED` appointments before `slot_start_at` (`422` after start time, `409` if `CHECKED_IN`). Doctors may cancel `BOOKED` and `CHECKED_IN` appointments. No `NO_SHOW` status in V1. All cancellations are audited. | State Machine & API |
| **UQ-05** | Patient Booking Limits | **Resolved:** No one-per-day limit; a patient may book multiple appointments on the same clinic day (including across different doctors and adjacent slots) provided their time intervals do not overlap (**BR-13**). Overlapping active patient appointments are rejected via PostgreSQL exclusion constraint (`409 PATIENT_APPOINTMENT_OVERLAP`). | Booking Constraints & UX |
| **UQ-06** | Doctor Clinical Access | **M6 Safe Default (`ADR-006`) — Owner Approval Pending:** Enforced strict assigned-doctor scoping (`doctor_id = auth.doctorProfileId`) in Milestone 6; cross-doctor read access requires explicit clinic-owner approval before implementation. | Authorization & Privacy Policy |
| **UQ-07** | Patient Visibility | **M6 Safe Default (`ADR-007`) — Owner Approval Pending:** Consultation notes and AI summaries remain strictly doctor-internal in Milestone 6; no patient-facing note/summary endpoints exist without owner approval. | Patient Portal & Privacy |
| **UQ-08** | Holidays & Exceptions | **Resolved:** Support **both** clinic-wide holidays (`doctor_id IS NULL`, applying to all doctors) and doctor-specific holidays (`doctor_id IS NOT NULL`), in addition to per-doctor schedule exceptions and blocked slots. | Schedule Data Model |
| **UQ-09** | Patient Registration | **Resolved (M2):** Initial registration requires `fullName`, `email`, `password` (with optional `phone`); `dateOfBirth` and `gender` are excluded. Email verification is **not** a mandatory booking prerequisite in V1 (`email_verified_at` is reserved for future optional verification, which would require external SMTP/transactional email provider setup). | Registration Schema & Auth Flow |
| **UQ-10** | Notifications | **M6 Default (`ADR-008`) — Confirmation Pending:** Email/SMS notifications remain out of scope for V1 (all workflows run in-app); enabling notifications later requires selecting and approving an external provider. | External Integrations & Queueing |
| **UQ-11** | AI Summary Format | **M6 Default (`ADR-009`) Implemented:** Structured 3-section draft (`Chief Complaint`, `Discussion`, `Follow-up Plan`); `"REVIEWED"` state triggers only on explicit doctor save/approval via `PUT /ai-summary/review`. | AI Prompting & Summary Schema |
| **UQ-12** | Compliance & Retention | **M6 Safe Default (`ADR-010`) — Legal Sign-off Required:** Built assuming India DPDP Act 2023 alignment (`Asia/Kolkata`), non-hard-deletion of clinical/audit rows, and zero-PII AI prompts; exact retention periods and signed DPAs must be finalized by clinic ownership before real patient data / production launch. | Legal Compliance & Retention Policy |
