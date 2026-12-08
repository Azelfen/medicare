import { useEffect, useRef, useState } from 'react';
import './PortalLogoutDialog.css';

interface PortalLogoutDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
}

export function PortalLogoutDialog({ open, onClose, onConfirm }: PortalLogoutDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (open && dialog && !dialog.open) {
      dialog.showModal();
      cancelRef.current?.focus();
    } else if (!open && dialog?.open) {
      dialog.close();
    }
  }, [open]);

  const confirmLogout = async () => {
    setProcessing(true);
    setError('');
    try {
      await onConfirm();
      setProcessing(false);
      onClose();
    } catch {
      setError('We could not log you out. Please try again.');
      setProcessing(false);
    }
  };

  return <dialog
    ref={dialogRef}
    className="portal-logout-dialog"
    aria-labelledby="portal-logout-title"
    aria-describedby="portal-logout-description"
    onCancel={event => { event.preventDefault(); if (!processing) onClose(); }}
  >
    <div className="portal-logout-dialog-content">
      <h2 id="portal-logout-title">Log out?</h2>
      <p id="portal-logout-description">Are you sure you want to log out of your MediCare account?</p>
      {error && <p className="portal-logout-error" role="alert">{error}</p>}
      <div className="portal-logout-actions">
        <button ref={cancelRef} type="button" className="portal-logout-cancel" disabled={processing} onClick={onClose}>Cancel</button>
        <button type="button" className="portal-logout-confirm" disabled={processing} onClick={() => void confirmLogout()}>
          {processing ? <><span className="portal-logout-spinner" aria-hidden="true" />Logging out…</> : 'Log out'}
        </button>
      </div>
    </div>
  </dialog>;
}
