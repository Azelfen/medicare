import { useEffect, useRef, useState } from 'react';
import { ApiError } from './api';

interface PatientCancellationRequestDialogProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (reason: string) => Promise<void>;
}

export function PatientCancellationRequestDialog({ open, onClose, onSubmit }: PatientCancellationRequestDialogProps) {
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const onCloseRef = useRef(onClose);
  const submittingRef = useRef(submitting);

  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);
  useEffect(() => { submittingRef.current = submitting; }, [submitting]);

  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    textareaRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submittingRef.current) {
        setReason('');
        setError('');
        onCloseRef.current();
      }
      if (event.key !== 'Tab') return;
      const dialog = textareaRef.current?.closest('[role="dialog"]');
      const focusable = dialog?.querySelectorAll<HTMLElement>('button:not(:disabled), textarea:not(:disabled)');
      if (!focusable?.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      previouslyFocused?.focus();
    };
  }, [open]);

  if (!open) return null;

  const submit = async () => {
    const trimmedReason = reason.trim();
    if (!trimmedReason || submitting) return;
    setSubmitting(true);
    setError('');
    try {
      await onSubmit(trimmedReason);
      setReason('');
      setError('');
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : 'The cancellation request could not be sent. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const close = () => {
    if (submitting) return;
    setReason('');
    setError('');
    onClose();
  };

  return <div className="patient-modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) close(); }}>
    <section className="patient-modal" role="dialog" aria-modal="true" aria-labelledby="patient-cancel-request-title" aria-describedby="patient-cancel-request-description">
      <h2 id="patient-cancel-request-title">Request Cancellation</h2>
      <p id="patient-cancel-request-description">Clinic staff will review your request. Your appointment remains active until a decision is made.</p>
      {error && <p className="patient-alert" role="alert">{error}</p>}
      <label htmlFor="patient-cancel-reason">Reason for cancellation<textarea id="patient-cancel-reason" ref={textareaRef} required maxLength={500} value={reason} onChange={event => setReason(event.target.value)} aria-invalid={Boolean(error)} /></label>
      <div className="patient-modal-actions">
        <button type="button" className="patient-button secondary" disabled={submitting} onClick={close}>Close</button>
        <button type="button" className="patient-button" disabled={!reason.trim() || submitting} onClick={() => void submit()}>{submitting ? 'Submitting…' : 'Submit request'}</button>
      </div>
    </section>
  </div>;
}
