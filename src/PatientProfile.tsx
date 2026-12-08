import { useState } from 'react';
import type { FormEvent } from 'react';
import { useAuth } from './AuthContext';
import { ChangePasswordModal } from './Profile';
import './PatientPortalFigma.css';

export function PatientProfile() {
  const { user, passwordChangeAvailable, updateProfileDetails } = useAuth();
  const [editing, setEditing] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [name, setName] = useState(user?.name ?? '');
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const save = async (event: FormEvent) => { event.preventDefault(); setError(''); setNotice(''); setSaving(true); const result=await updateProfileDetails({name,phone}); setSaving(false); if(result.error){setError(result.error);return;} setNotice(result.notice);setEditing(false); };
  return <main className="patient-portal-page"><div className="patient-page-heading"><h1>My Profile</h1><p>Update your name and contact number.</p></div>
    <form className="patient-profile-card" onSubmit={save}><label>Full name<input required readOnly={!editing} value={name} onChange={event=>setName(event.target.value)}/></label><label>Email address<input type="email" readOnly value={user?.email ?? ''}/><small>Your sign-in email address. This cannot be changed here.</small></label><label>Contact number<input inputMode="numeric" maxLength={11} readOnly={!editing} value={phone} onChange={event=>setPhone(event.target.value.replace(/\D/g,''))}/></label>
      <div className="patient-profile-actions">{editing ? <><button type="button" className="patient-button secondary" onClick={()=>{setName(user?.name??'');setPhone(user?.phone??'');setEditing(false);setError('');}}>Cancel Editing</button><button className="patient-button" disabled={saving}>{saving?'Saving…':'Save Changes'}</button></> : <button type="button" className="patient-button" onClick={()=>{setEditing(true);setNotice('');}}>Edit Profile</button>}</div>
      {error&&<p className="patient-alert" role="alert">{error}</p>}{notice&&<p className="patient-profile-success" role="status">{notice}</p>}
    </form><section className="patient-profile-card patient-password-card"><h2>Change Password</h2><p>Update the password you use to sign in.</p>{passwordChangeAvailable ? <button type="button" className="patient-button secondary" onClick={() => setChangingPassword(true)}>Change Password</button> : <p className="patient-password-managed" role="status">Your sign-in provider manages your password. Password changes are unavailable here.</p>}</section>
    {changingPassword && <ChangePasswordModal onClose={() => setChangingPassword(false)} />}
  </main>;
}
