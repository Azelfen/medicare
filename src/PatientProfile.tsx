import { useState } from 'react';
import type { FormEvent } from 'react';
import { useAuth } from './AuthContext';
import { ProfileModal } from './Profile';
import './PatientPortalFigma.css';

export function PatientProfile() {
  const { user, updateAccount } = useAuth();
  const [editing, setEditing] = useState(false);
  const [editingAccount, setEditingAccount] = useState(false);
  const [name, setName] = useState(user?.name ?? '');
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const save = async (event: FormEvent) => { event.preventDefault(); setError(''); setNotice(''); setSaving(true); const result=await updateAccount({name,phone,email:user?.email ?? '',currentPassword:'',newPassword:''}); setSaving(false); if(result.error){setError(result.error);return;} setNotice(result.notice);setEditing(false); };
  return <main className="patient-portal-page"><div className="patient-page-heading"><h1>My Profile</h1><p>Review and update your contact information.</p></div>
    <form className="patient-profile-card" onSubmit={save}><label>Full name<input required readOnly={!editing} value={name} onChange={event=>setName(event.target.value)}/></label><label>Email address<input type="email" readOnly value={user?.email ?? ''}/><small>Email is managed by your sign-in provider.</small></label><label>Contact number<input inputMode="numeric" maxLength={11} readOnly={!editing} value={phone} onChange={event=>setPhone(event.target.value.replace(/\D/g,''))}/></label>
      <div className="patient-profile-actions">{editing ? <><button type="button" className="patient-button secondary" onClick={()=>{setName(user?.name??'');setPhone(user?.phone??'');setEditing(false);setError('');}}>Cancel Editing</button><button className="patient-button" disabled={saving}>{saving?'Saving…':'Save Changes'}</button></> : <button type="button" className="patient-button" onClick={()=>{setEditing(true);setNotice('');}}>Edit Profile</button>}</div>
      {error&&<p className="patient-alert" role="alert">{error}</p>}{notice&&<p className="patient-profile-success" role="status">{notice}</p>}
    </form><section className="patient-profile-card"><h2>Account Information</h2><p><strong>Account email:</strong> {user?.email}</p><p><strong>Account status:</strong> Verified</p><button type="button" className="patient-button secondary" onClick={() => setEditingAccount(true)}>Email and password settings</button></section>
    {editingAccount && <div className="patient-profile-modal-host"><ProfileModal onClose={() => setEditingAccount(false)} /></div>}
  </main>;
}
