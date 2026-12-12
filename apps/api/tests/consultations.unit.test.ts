import { describe, expect, it } from 'vitest';
import {
  AiInvalidResponseError,
  AiProviderDisabledError,
  AiSafetyViolationError,
  DisabledConsultationSummarizer,
  MockConsultationSummarizer,
  redactClinicalIdentifiers,
  validateGeneratedSummaryText,
} from '../src/modules/ai-summary/aiSummary.service.js';

describe('AI clinical safety & provider-independent summarizer', () => {
  it('MockConsultationSummarizer generates structured 3-section summary without inventing facts', async () => {
    const summarizer = new MockConsultationSummarizer();
    expect(summarizer.providerName).toBe('mock');

    const result = await summarizer.summarize({
      consultationNotes: 'Persistent dry cough for 4 days.\nVitals normal.',
      appointmentContext: {
        durationMinutes: 30,
        visitDateIst: '2026-12-14',
      },
    });

    expect(result.modelIdentifier).toBe('mock-summarizer-v1');
    expect(result.summaryText).toContain('## Chief Complaint');
    expect(result.summaryText).toContain('## Discussion');
    expect(result.summaryText).toContain('## Follow-up Plan');
    expect(result.summaryText).toContain('2026-12-14');
    expect(result.summaryText).toContain('Persistent dry cough for 4 days.');
  });

  it('rejects empty/whitespace summaries and enforces no-diagnosis, no-prescription guardrails', () => {
    expect(() => validateGeneratedSummaryText('   ')).toThrow(AiInvalidResponseError);

    expect(() =>
      validateGeneratedSummaryText('Diagnosis: Community-acquired pneumonia.'),
    ).toThrow(AiSafetyViolationError);

    expect(() =>
      validateGeneratedSummaryText('Patient diagnosed with seasonal asthma.'),
    ).toThrow(AiSafetyViolationError);

    expect(() =>
      validateGeneratedSummaryText('Prescribed Amoxicillin 500mg three times daily.'),
    ).toThrow(AiSafetyViolationError);

    expect(() =>
      validateGeneratedSummaryText('Take 500 mg twice daily after meals.'),
    ).toThrow(AiSafetyViolationError);

    const safeText =
      '## Chief Complaint\nDiscussed blood pressure logs. No diagnosis confirmed; not prescribed new medication.';
    expect(validateGeneratedSummaryText(safeText)).toBe(safeText);
  });

  it('DisabledConsultationSummarizer fails safely with AiProviderDisabledError', async () => {
    const disabled = new DisabledConsultationSummarizer();
    expect(disabled.providerName).toBe('disabled');
    await expect(disabled.summarize()).rejects.toThrow(AiProviderDisabledError);
  });

  it('redactClinicalIdentifiers masks emails, phones, and labeled IDs without scrubbing vitals', () => {
    const res = redactClinicalIdentifiers(
      'Patient Name: Aarav Rao\nEmail: aarav@example.com\nPhone: +91 98765 43210\nBP 120/80 on 2026-12-14.',
    );
    expect(res.redactionApplied).toBe(true);
    expect(res.redactedText).not.toContain('Aarav Rao');
    expect(res.redactedText).not.toContain('aarav@example.com');
    expect(res.redactedText).not.toContain('98765 43210');
    expect(res.redactedText).toContain('BP 120/80');
    expect(res.redactedText).toContain('2026-12-14');
  });
});

