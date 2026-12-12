import type { Prisma, PrismaClient } from '@prisma/client';
import type { UserRole } from '@clinicflow/shared';

export type AuditAction =
  | 'AUTH_REGISTER_SUCCESS'
  | 'AUTH_LOGIN_SUCCESS'
  | 'AUTH_LOGIN_FAILED'
  | 'AUTH_REFRESH_SUCCESS'
  | 'AUTH_REFRESH_REUSE_DETECTED'
  | 'AUTH_LOGOUT'
  | 'AUTH_PASSWORD_CHANGED'
  | 'USER_DEACTIVATED'
  | 'DOCTOR_PROVISIONED'
  | 'DOCTOR_SCHEDULE_UPDATED'
  | 'DOCTOR_EXCEPTION_UPSERTED'
  | 'DOCTOR_EXCEPTION_DELETED'
  | 'DOCTOR_HOLIDAY_CREATED'
  | 'DOCTOR_HOLIDAY_DELETED'
  | 'CLINIC_HOLIDAY_CREATED'
  | 'CLINIC_HOLIDAY_DELETED'
  | 'DOCTOR_BLOCK_CREATED'
  | 'DOCTOR_BLOCK_DELETED'
  | 'APPOINTMENT_BOOKED'
  | 'APPOINTMENT_CANCELLED'
  | 'APPOINTMENT_STATUS_UPDATED'
  | 'CONSULTATION_NOTE_CREATED'
  | 'CONSULTATION_NOTE_UPDATED'
  | 'AI_SUMMARY_GENERATED'
  | 'AI_SUMMARY_FAILED'
  | 'AI_SUMMARY_REVIEWED';

export interface RecordAuditEventInput {
  actorUserId?: string | null;
  actorRole?: UserRole | 'ADMIN_CLI' | null;
  action: AuditAction;
  resourceType: string;
  resourceId?: string | null;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
  requestId?: string | null;
}

type DbClient = PrismaClient | Prisma.TransactionClient;

const FORBIDDEN_METADATA_KEYS = new Set([
  'password',
  'passwordhash',
  'token',
  'accesstoken',
  'refreshtoken',
  'rawnotes',
  'generatedsummary',
  'editedsummary',
  'secret',
  'authorization',
  'cookie',
]);

function sanitizeMetadata(
  input: Record<string, unknown> | undefined,
): Prisma.InputJsonObject | undefined {
  if (!input) {
    return undefined;
  }

  const sanitized: Record<string, Prisma.InputJsonValue | null> = {};
  for (const [key, value] of Object.entries(input)) {
    if (FORBIDDEN_METADATA_KEYS.has(key.toLowerCase())) {
      continue;
    }
    if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean' ||
      value === null
    ) {
      sanitized[key] = value;
    }
  }

  return Object.keys(sanitized).length > 0 ? sanitized : undefined;
}

/**
 * Append-only audit log writer. Update and delete operations are intentionally
 * omitted from the application layer and blocked by a PostgreSQL trigger.
 */
export async function recordAuditEvent(
  db: DbClient,
  input: RecordAuditEventInput,
): Promise<void> {
  const sanitizedMetadata = sanitizeMetadata(input.metadata);

  await db.auditLog.create({
    data: {
      actorUserId: input.actorUserId ?? null,
      actorRole: input.actorRole ?? null,
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId ?? null,
      ...(sanitizedMetadata ? { metadataJson: sanitizedMetadata } : {}),
      ipAddress: input.ipAddress ?? null,
      requestId: input.requestId ?? null,
    },
  });
}
