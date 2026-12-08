import { useState } from 'react';
import type { FormEvent } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { useAuth } from './AuthContext';

type PasswordField = 'current' | 'new' | 'confirm';

export function ChangePasswordModal({ onClose }: { onClose: () => void }) {
  const { changePassword } = useAuth();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [visible, setVisible] = useState<Record<PasswordField, boolean>>({ current: false, new: false, confirm: false });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);

  const toggleVisible = (field: PasswordField) => setVisible(existing => ({ ...existing, [field]: !existing[field] }));
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    setNotice('');
    if (newPassword.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New passwords do not match.');
      return;
    }
    setSaving(true);
    const result = await changePassword({ currentPassword, newPassword });
    setSaving(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setNotice(result.notice);
  };

  const passwordInput = (field: PasswordField, label: string, value: string, onChange: (value: string) => void, autoComplete: string) => <label className="patient-password-field" key={field}>
    <span>{label}</span>
    <span className="patient-password-input-wrap">
      <input type={visible[field] ? 'text' : 'password'} value={value} onChange={event => onChange(event.target.value)} autoComplete={autoComplete} required disabled={saving} />
      <button type="button" className="patient-password-visibility" onClick={() => toggleVisible(field)} aria-label={`${visible[field] ? 'Hide' : 'Show'} ${label.toLowerCase()}`} aria-pressed={visible[field]} disabled={saving}>
        {visible[field] ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
      </button>
    </span>
  </label>;

  return <div className="patient-password-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !saving) onClose(); }}>
    <form className="patient-password-modal" onSubmit={submit} aria-labelledby="patient-password-title">
      <h2 id="patient-password-title">Change Password</h2>
      <p>Update the password you use to sign in.</p>
      {passwordInput('current', 'Current password', currentPassword, setCurrentPassword, 'current-password')}
      {passwordInput('new', 'New password', newPassword, setNewPassword, 'new-password')}
      {passwordInput('confirm', 'Confirm new password', confirmPassword, setConfirmPassword, 'new-password')}
      {error && <p className="patient-alert" role="alert">{error}</p>}
      {notice && <p className="patient-profile-success" role="status">{notice}</p>}
      <div className="patient-password-modal-actions">
        <button type="button" className="patient-button secondary" onClick={onClose} disabled={saving}>Cancel</button>
        <button type="submit" className="patient-button" disabled={saving}>{saving ? 'Saving…' : 'Save Password'}</button>
      </div>
    </form>
  </div>;
}
