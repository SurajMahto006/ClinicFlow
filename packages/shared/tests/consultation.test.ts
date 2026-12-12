import { describe, expect, it } from 'vitest';
import {
  aiSummaryGenerateSchema,
  aiSummaryReviewSchema,
  createConsultationNoteSchema,
  updateConsultationNoteSchema,
} from '../src/contracts/consultation.js';

describe('shared consultation contracts', () => {
  it('validates non-empty trimmed consultation notes and rejects blank or extra fields', () => {
    const valid = createConsultationNoteSchema.parse({
      rawNotes: '  Patient reports mild seasonal fatigue for 3 days.  ',
    });
    expect(valid.rawNotes).toBe('Patient reports mild seasonal fatigue for 3 days.');

    expect(() => updateConsultationNoteSchema.parse({ rawNotes: '   ' })).toThrow();
    expect(() =>
      createConsultationNoteSchema.parse({ rawNotes: 'Valid text', extra: true }),
    ).toThrow();
  });

  it('validates AI summary generate and review schemas strictly', () => {
    expect(aiSummaryGenerateSchema.parse({})).toEqual({});
    expect(() => aiSummaryGenerateSchema.parse({ promptOverride: 'hack' })).toThrow();

    const reviewed = aiSummaryReviewSchema.parse({
      editedSummary: '  ## Chief Complaint\nReviewed text  ',
    });
    expect(reviewed.editedSummary).toBe('## Chief Complaint\nReviewed text');
    expect(() => aiSummaryReviewSchema.parse({ editedSummary: '  ' })).toThrow();
  });
});

