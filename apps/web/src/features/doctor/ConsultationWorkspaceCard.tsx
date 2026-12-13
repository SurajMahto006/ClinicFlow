import * as React from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  aiSummaryReviewSchema,
  createConsultationNoteSchema,
  type AiSummaryReviewInput,
  type AppointmentStatus,
  type CreateConsultationNoteInput,
  type ReviewStatus,
} from '@clinicflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  FileText,
  RotateCcw,
  Save,
  Sparkles,
} from 'lucide-react';
import { useForm } from 'react-hook-form';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Skeleton } from '../../components/ui/Feedback';
import { FieldError, Label } from '../../components/ui/Input';
import { ApiClientError } from '../../lib/apiClient';
import { cn } from '../../lib/cn';
import { formatInstantInIst } from '../../lib/timezone';
import {
  doctorKeys,
  generateAiSummaryRequest,
  getApiV1Metadata,
  getAppointmentConsultation,
  reviewAiSummaryRequest,
  saveConsultationNotesRequest,
} from './doctorApi';

function ReviewStatusPill({
  status,
  aiDisabled,
}: {
  status: ReviewStatus | null;
  aiDisabled?: boolean;
}): React.ReactElement {
  if (status === 'REVIEWED') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-success-container text-on-success-container font-label text-label-md">
        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
        <span>Reviewed &amp; Approved</span>
      </span>
    );
  }
  if (status === 'PENDING_REVIEW') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-warning-container text-on-warning-container font-label text-label-md">
        <Clock className="w-3.5 h-3.5" aria-hidden="true" />
        <span>Pending Doctor Review</span>
      </span>
    );
  }
  if (status === 'FAILED') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-error-container text-on-error-container font-label text-label-md">
        <AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />
        <span>Generation Failed</span>
      </span>
    );
  }
  if (aiDisabled && !status) {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-surface-container text-on-surface-variant font-label text-label-md">
        <span>Disabled in Staging</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-surface-container text-on-surface-variant font-label text-label-md">
      <span>Not Generated</span>
    </span>
  );
}

export function ConsultationWorkspaceCard({
  appointmentId,
  appointmentStatus,
}: {
  appointmentId: string;
  appointmentStatus: AppointmentStatus;
}): React.ReactElement {
  const queryClient = useQueryClient();
  const isClinicalUnlocked =
    appointmentStatus === 'IN_PROGRESS' || appointmentStatus === 'COMPLETED';

  const [notesFeedback, setNotesFeedback] = React.useState<{
    tone: 'success' | 'error';
    message: string;
  } | null>(null);

  const [aiFeedback, setAiFeedback] = React.useState<{
    tone: 'success' | 'error';
    message: string;
  } | null>(null);

  const consultationQuery = useQuery({
    queryKey: doctorKeys.consultation(appointmentId),
    queryFn: ({ signal }) => getAppointmentConsultation(appointmentId, signal),
    enabled: Boolean(appointmentId) && isClinicalUnlocked,
  });

  const apiMetadataQuery = useQuery({
    queryKey: doctorKeys.apiMetadata,
    queryFn: ({ signal }) => getApiV1Metadata(signal),
    enabled: isClinicalUnlocked,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const isAiDisabled = apiMetadataQuery.data?.aiEnabled === false;

  const notesForm = useForm<CreateConsultationNoteInput>({
    resolver: zodResolver(createConsultationNoteSchema),
    defaultValues: { rawNotes: '' },
  });

  const reviewForm = useForm<AiSummaryReviewInput>({
    resolver: zodResolver(aiSummaryReviewSchema),
    defaultValues: { editedSummary: '' },
  });

  const data = consultationQuery.data;
  const savedNote = data?.consultationNote ?? null;
  const aiSummary = data?.aiSummary ?? null;

  React.useEffect(() => {
    if (savedNote) {
      notesForm.reset({ rawNotes: savedNote.rawNotes });
    }
  }, [savedNote, notesForm]);

  React.useEffect(() => {
    if (aiSummary && aiSummary.reviewStatus !== 'FAILED') {
      reviewForm.reset({
        editedSummary: aiSummary.editedSummary ?? aiSummary.generatedSummary ?? '',
      });
    } else if (!aiSummary) {
      reviewForm.reset({ editedSummary: '' });
    }
  }, [aiSummary, reviewForm]);

  const saveNotesMutation = useMutation({
    mutationFn: (values: CreateConsultationNoteInput) =>
      saveConsultationNotesRequest(appointmentId, values),
    onSuccess: (updated) => {
      setNotesFeedback({
        tone: 'success',
        message: 'Consultation notes saved.',
      });
      queryClient.setQueryData(doctorKeys.consultation(appointmentId), updated);
    },
    onError: (err) => {
      setNotesFeedback({
        tone: 'error',
        message:
          err instanceof ApiClientError
            ? err.message
            : 'Unable to save consultation notes right now.',
      });
    },
  });

  const generateMutation = useMutation({
    mutationFn: () => generateAiSummaryRequest(appointmentId),
    onSuccess: (updated) => {
      setAiFeedback({
        tone: 'success',
        message:
          'AI draft generated. Please review and edit carefully before approving.',
      });
      queryClient.setQueryData(doctorKeys.consultation(appointmentId), updated);
    },
    onError: (err) => {
      setAiFeedback({
        tone: 'error',
        message:
          err instanceof ApiClientError
            ? err.message
            : 'AI summary generation failed. Your saved consultation notes remain intact.',
      });
      void queryClient.invalidateQueries({
        queryKey: doctorKeys.consultation(appointmentId),
      });
    },
  });

  const reviewMutation = useMutation({
    mutationFn: (values: AiSummaryReviewInput) =>
      reviewAiSummaryRequest(appointmentId, values),
    onSuccess: (updated) => {
      setAiFeedback({
        tone: 'success',
        message: 'Summary reviewed and approved.',
      });
      queryClient.setQueryData(doctorKeys.consultation(appointmentId), updated);
    },
    onError: (err) => {
      setAiFeedback({
        tone: 'error',
        message:
          err instanceof ApiClientError
            ? err.message
            : 'Unable to approve the summary right now.',
      });
    },
  });

  if (!isClinicalUnlocked) {
    return (
      <Card className="p-6 flex flex-col gap-3">
        <div className="flex items-center gap-2.5">
          <FileText className="w-5 h-5 text-on-surface" aria-hidden="true" />
          <h2 className="font-headline text-headline-sm text-on-surface">
            Consultation Notes &amp; AI Summary
          </h2>
        </div>
        <p className="text-body-md text-on-surface-variant">
          Consultation notes and AI summary generation unlock once the appointment is{' '}
          <strong className="text-on-surface">In Progress</strong> or{' '}
          <strong className="text-on-surface">Completed</strong>.
        </p>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Consultation Notes Card */}
      <Card className="p-6 flex flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <FileText className="w-5 h-5 text-on-surface" aria-hidden="true" />
            <div>
              <h2 className="font-headline text-headline-sm text-on-surface">
                Consultation Notes
              </h2>
              <p className="text-body-sm text-on-surface-variant">
                Original physician documentation (never overwritten by AI output).
              </p>
            </div>
          </div>

          {savedNote ? (
            <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
              Updated {formatInstantInIst(savedNote.updatedAt)}
            </span>
          ) : (
            <span className="px-2.5 py-1 rounded-full bg-surface-container-low border border-outline-variant font-label text-label-sm text-on-surface-variant">
              Not yet recorded
            </span>
          )}
        </div>

        {notesFeedback ? <Alert tone={notesFeedback.tone}>{notesFeedback.message}</Alert> : null}

        {consultationQuery.isLoading ? (
          <Skeleton className="h-36 w-full" />
        ) : consultationQuery.isError ? (
          <Alert tone="error">
            {consultationQuery.error instanceof ApiClientError
              ? consultationQuery.error.message
              : 'Unable to load consultation notes.'}
          </Alert>
        ) : (
          <form
            onSubmit={notesForm.handleSubmit((values) => {
              setNotesFeedback(null);
              saveNotesMutation.mutate(values);
            })}
            className="flex flex-col gap-3"
            noValidate
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="consultation-raw-notes">Doctor consultation notes</Label>
              <textarea
                id="consultation-raw-notes"
                rows={6}
                placeholder="Document patient presentation, clinical observations, examination findings, and follow-up plan..."
                aria-invalid={Boolean(notesForm.formState.errors.rawNotes)}
                aria-describedby={
                  notesForm.formState.errors.rawNotes ? 'consultation-notes-error' : undefined
                }
                className={cn(
                  'w-full rounded-[12px] border bg-surface px-3.5 py-2.5 text-body-md text-on-surface placeholder:text-outline focus:outline-none focus:ring-2 transition-colors duration-120',
                  notesForm.formState.errors.rawNotes
                    ? 'border-error focus:border-error focus:ring-error/20'
                    : 'border-outline-variant focus:border-primary focus:ring-primary/20',
                )}
                {...notesForm.register('rawNotes')}
              />
              <FieldError
                id="consultation-notes-error"
                message={notesForm.formState.errors.rawNotes?.message}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <span className="text-body-sm text-on-surface-variant">
                {notesForm.formState.isDirty
                  ? 'You have unsaved changes in your consultation notes.'
                  : savedNote
                    ? 'All consultation note edits saved.'
                    : 'Save notes before triggering an AI summary.'}
              </span>
              <Button
                type="submit"
                disabled={saveNotesMutation.isPending}
              >
                <Save className="w-4 h-4" aria-hidden="true" />
                <span>
                  {saveNotesMutation.isPending ? 'Saving...' : 'Save consultation notes'}
                </span>
              </Button>
            </div>
          </form>
        )}
      </Card>

      {/* AI Summary Draft & Mandatory Doctor Review Card */}
      <Card className="p-6 flex flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Sparkles className="w-5 h-5 text-secondary" aria-hidden="true" />
            <div>
              <h2 className="font-headline text-headline-sm text-on-surface">
                AI Summary Draft &amp; Physician Review
              </h2>
              <p className="text-body-sm text-on-surface-variant">
                Manual trigger only • Structured draft (Chief Complaint, Discussion, Follow-up Plan)
              </p>
            </div>
          </div>

          <ReviewStatusPill
            status={aiSummary?.reviewStatus ?? null}
            aiDisabled={isAiDisabled}
          />
        </div>

        {isAiDisabled ? (
          <Alert tone="warning" title="AI summary generation is disabled in staging">
            External AI providers are disabled for this environment. Consultation notes can still be recorded and saved safely, while manual review remains available for any existing drafts.
          </Alert>
        ) : (
          <Alert tone="info">
            AI-generated drafts do not diagnose or prescribe and must be reviewed and edited by the attending doctor before approval. Original consultation notes remain unchanged if AI fails.
          </Alert>
        )}

        {aiFeedback ? <Alert tone={aiFeedback.tone}>{aiFeedback.message}</Alert> : null}

        {aiSummary?.reviewStatus === 'FAILED' && aiSummary.failureReason ? (
          <Alert tone="error" title="Previous AI generation failed">
            {aiSummary.failureReason}
          </Alert>
        ) : null}

        {aiSummary?.reviewStatus === 'REVIEWED' ? (
          <div className="flex flex-col gap-3 rounded-[12px] bg-surface-container-low border border-outline-variant p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-label text-label-md text-on-surface">
                Approved Summary
              </span>
              {aiSummary.reviewedAt ? (
                <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                  Approved {formatInstantInIst(aiSummary.reviewedAt)}
                </span>
              ) : null}
            </div>
            <div className="whitespace-pre-wrap text-body-md text-on-surface">
              {aiSummary.editedSummary}
            </div>
            {aiSummary.providerName || aiSummary.modelIdentifier ? (
              <p className="font-mono text-mono-sm text-outline pt-2 border-t border-outline-variant">
                Draft source: {aiSummary.providerName ?? 'provider'} /{' '}
                {aiSummary.modelIdentifier ?? 'unknown'}
              </p>
            ) : null}
          </div>
        ) : (
          <div className="flex flex-col gap-5">
            <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-[12px] bg-primary-soft/60 border border-secondary/20">
              <p className="text-body-sm text-on-primary-soft">
                {isAiDisabled
                  ? 'AI summary generation is disabled in this environment. Save consultation notes above without triggering AI requests.'
                  : !savedNote
                    ? 'Save consultation notes above first to enable manual AI summary generation.'
                    : notesForm.formState.isDirty
                      ? 'Save your updated consultation notes first so the AI draft reflects your latest text.'
                      : aiSummary?.reviewStatus === 'PENDING_REVIEW'
                        ? 'Draft ready below for editing and approval, or regenerate a fresh draft.'
                        : aiSummary?.reviewStatus === 'FAILED'
                          ? 'You can retry AI summary generation or write your summary manually.'
                          : 'Ready to generate an assistive draft from your saved consultation notes.'}
              </p>

              <Button
                type="button"
                variant="primary"
                disabled={
                  isAiDisabled ||
                  !savedNote ||
                  notesForm.formState.isDirty ||
                  generateMutation.isPending ||
                  reviewMutation.isPending
                }
                onClick={() => {
                  if (isAiDisabled) {
                    return;
                  }
                  setAiFeedback(null);
                  generateMutation.mutate();
                }}
              >
                {aiSummary?.reviewStatus === 'PENDING_REVIEW' ||
                aiSummary?.reviewStatus === 'FAILED' ? (
                  <RotateCcw className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Sparkles className="w-4 h-4" aria-hidden="true" />
                )}
                <span>
                  {isAiDisabled
                    ? 'AI generation disabled'
                    : generateMutation.isPending
                      ? 'Generating...'
                      : aiSummary?.reviewStatus === 'FAILED'
                        ? 'Retry AI summary'
                        : aiSummary?.reviewStatus === 'PENDING_REVIEW'
                          ? 'Regenerate draft'
                          : 'Generate AI summary'}
                </span>
              </Button>
            </div>

            {aiSummary?.reviewStatus === 'PENDING_REVIEW' ? (
              <form
                onSubmit={reviewForm.handleSubmit((values) => {
                  setAiFeedback(null);
                  reviewMutation.mutate(values);
                })}
                className="flex flex-col gap-3"
                noValidate
              >
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="ai-summary-editor">
                    Review &amp; edit summary before approval
                  </Label>
                  <textarea
                    id="ai-summary-editor"
                    rows={7}
                    aria-invalid={Boolean(reviewForm.formState.errors.editedSummary)}
                    aria-describedby={
                      reviewForm.formState.errors.editedSummary ? 'ai-summary-error' : undefined
                    }
                    className={cn(
                      'w-full rounded-[12px] border bg-surface px-3.5 py-2.5 text-body-md text-on-surface focus:outline-none focus:ring-2 transition-colors duration-120',
                      reviewForm.formState.errors.editedSummary
                        ? 'border-error focus:border-error focus:ring-error/20'
                        : 'border-outline-variant focus:border-primary focus:ring-primary/20',
                    )}
                    {...reviewForm.register('editedSummary')}
                  />
                  <FieldError
                    id="ai-summary-error"
                    message={reviewForm.formState.errors.editedSummary?.message}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <span className="font-mono text-mono-sm text-outline">
                    Model: {aiSummary.modelIdentifier ?? 'unknown'} ({aiSummary.providerName ?? 'provider'})
                  </span>
                  <Button
                    type="submit"
                    variant="success"
                    disabled={reviewMutation.isPending || generateMutation.isPending}
                  >
                    <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                    <span>
                      {reviewMutation.isPending
                        ? 'Approving...'
                        : 'Approve & save reviewed summary'}
                    </span>
                  </Button>
                </div>
              </form>
            ) : null}
          </div>
        )}
      </Card>
    </div>
  );
}

