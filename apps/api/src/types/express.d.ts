import type { Logger } from 'pino';
import type { UserRole } from '@clinicflow/shared';

export interface AuthenticatedContext {
  userId: string;
  role: UserRole;
  sessionFamilyId: string;
  patientProfileId: string | null;
  doctorProfileId: string | null;
}

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
      log: Logger;
      auth?: AuthenticatedContext;
    }
  }
}

export {};
