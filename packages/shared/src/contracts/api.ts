import { z } from 'zod';

export const apiErrorEnvelopeSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.record(z.string(), z.unknown()).optional(),
    requestId: z.string(),
  }),
});

export type ApiErrorEnvelope = z.infer<typeof apiErrorEnvelopeSchema>;

export interface HealthResponse {
  status: 'ok';
  service: string;
  timestamp: string;
}

export interface ReadyResponse {
  status: 'ready' | 'not_ready';
  checks: {
    database: 'up' | 'down';
  };
  timestamp: string;
}

export interface ApiV1MetadataDto {
  service: string;
  version: string;
  status: string;
  clinicTimezone: string;
  appointmentDurationMinutes: number;
  aiEnabled: boolean;
}
