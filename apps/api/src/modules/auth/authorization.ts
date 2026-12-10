import { ForbiddenError } from '../../lib/errors.js';
import type { AuthenticatedContext } from '../../types/express.js';

/**
 * Enforces strict patient record isolation: a patient may access or mutate
 * only records belonging to their own PatientProfile.
 */
export function assertPatientOwnership(
  auth: AuthenticatedContext,
  targetPatientProfileId: string,
): void {
  if (
    auth.role !== 'PATIENT' ||
    !auth.patientProfileId ||
    auth.patientProfileId !== targetPatientProfileId
  ) {
    throw new ForbiddenError('Access to another patient record is forbidden.');
  }
}

/**
 * Enforces doctor ownership for schedule management and assigned appointments.
 */
export function assertDoctorOwnership(
  auth: AuthenticatedContext,
  targetDoctorProfileId: string,
): void {
  if (
    auth.role !== 'DOCTOR' ||
    !auth.doctorProfileId ||
    auth.doctorProfileId !== targetDoctorProfileId
  ) {
    throw new ForbiddenError('Access is restricted to your own doctor profile.');
  }
}

/**
 * Encapsulates clinical record access policy for doctors.
 * Currently restricted strictly to the assigned doctor (pending UQ-06).
 */
export function assertDoctorClinicalRecordAccess(
  auth: AuthenticatedContext,
  assignedDoctorProfileId: string,
): void {
  assertDoctorOwnership(auth, assignedDoctorProfileId);
}
