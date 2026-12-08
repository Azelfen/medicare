import { createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { FirebaseError } from 'firebase/app';
import { EmailAuthProvider, createUserWithEmailAndPassword, onAuthStateChanged, reauthenticateWithCredential, sendPasswordResetEmail, signInWithEmailAndPassword, signOut, updatePassword, updateProfile, GoogleAuthProvider, sendEmailVerification, signInWithPopup} from 'firebase/auth';
import { doc, getDoc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import type { Unsubscribe } from 'firebase/firestore';
import { auth, db } from './firebase';

export type UserRole = 'patient' | 'admin' | 'staff' | null;

export interface AuthUser {
  name: string;
  email: string;
  phone: string;
  role: UserRole;
  branchId: string | null;
  active: boolean;
}

interface ProfileDetails {
  name: string;
  phone: string;
}

interface PasswordChange {
  currentPassword: string;
  newPassword: string;
}

interface ProfileResult {
  error: string;
  notice: string;
}

interface AuthValue {
  user: AuthUser | null;
  passwordChangeAvailable: boolean;
  register: (name: string, email: string, password: string) => Promise<string | null>;
  login: (email: string, password: string) => Promise<string | null>;
  requestPasswordReset: (email: string) => Promise<ProfileResult>;
  logout: () => void;
  updateProfileDetails: (changes: ProfileDetails) => Promise<ProfileResult>;
  changePassword: (changes: PasswordChange) => Promise<ProfileResult>;
  loginWithGoogle: () => Promise<string | null>;
  resendVerification: (email: string, password: string) => Promise<ProfileResult>;
  saveContact: (phone: string) => Promise<void>;
}

function authMessage(error: unknown): string {
  if (error instanceof FirebaseError) {
    switch (error.code) {
      case 'auth/email-already-in-use':
        return 'An account with this email already exists.';

      case 'auth/invalid-credential':

      case 'auth/wrong-password':
        
      case 'auth/user-not-found':
        return 'Incorrect email or password. Please try again, or register if you are new.';

      case 'auth/user-disabled':
        return 'This account is disabled. Contact a MediCare administrator.';

      case 'auth/invalid-email':
        return 'Please enter a valid email address.';

      case 'auth/weak-password':
        return 'Password must be at least 6 characters.';

      case 'auth/too-many-requests':
        return 'Too many attempts. Please wait a moment and try again.';

      case 'auth/network-request-failed':
        return 'Network error. Please check your connection.';

      case 'auth/requires-recent-login':
        return 'Please log out and log in again, then retry.';

      case 'permission-denied':
        return 'You do not have permission.';

      case 'auth/popup-blocked':
        return 'Your browser blocked the Google window. Allow pop-ups and try again.';

      case 'auth/account-exists-with-different-credential':
        return 'This email is already registered. Log in with your password instead.';
    }
  }
  return 'Please try again.';
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let authGeneration = 0;
    let userSubscription: Unsubscribe | null = null;
    let branchSubscription: Unsubscribe | null = null;

    const unsubscribeAuth = onAuthStateChanged(auth, firebaseUser => {
      const generation = ++authGeneration;
      userSubscription?.();
      branchSubscription?.();
      userSubscription = null;
      branchSubscription = null;

      if (!firebaseUser || !firebaseUser.emailVerified) {
        setUser(null);
        setReady(true);
        return;
      }

      setReady(false);
      let currentBranchId: string | null = null;
      userSubscription = onSnapshot(doc(db, 'users', firebaseUser.uid), snapshot => {
        if (generation !== authGeneration) return;
        const data = snapshot.exists() ? snapshot.data() : null;
        const storedRole = data?.role;
        const role: UserRole = storedRole === 'admin' || storedRole === 'patient' || storedRole === 'staff' ? storedRole : null;
        const profile: AuthUser = {
          name: typeof data?.name === 'string' ? data.name : firebaseUser.displayName ?? '',
          email: firebaseUser.email ?? (typeof data?.email === 'string' ? data.email : ''),
          phone: typeof data?.phone === 'string' ? data.phone : '',
          role,
          branchId: role === 'staff' && typeof data?.branchId === 'string' ? data.branchId : null,
          active: role === 'patient' || role === 'admin'
        };

        branchSubscription?.();
        branchSubscription = null;
        currentBranchId = null;

        if (!snapshot.exists() || !data || !role) {
          setUser(profile);
          setReady(true);
          return;
        }

        if (role !== 'staff') {
          setUser(profile);
          setReady(true);
          return;
        }

        const branchId = profile.branchId;
        const staffProfileReady = data.active === true
          && data.provisioningStatus === 'complete'
          && branchId !== null
          && branchId.trim().length > 0;
        setUser({ ...profile, active: false });
        setReady(true);
        if (!staffProfileReady || !branchId) return;

        currentBranchId = branchId;
        branchSubscription = onSnapshot(doc(db, 'branches', branchId), branchSnapshot => {
          if (generation !== authGeneration || currentBranchId !== branchId) return;
          setUser({ ...profile, active: branchSnapshot.exists() && branchSnapshot.data().active === true });
        }, () => {
          if (generation === authGeneration && currentBranchId === branchId) setUser({ ...profile, active: false });
        });
      }, () => {
        if (generation !== authGeneration) return;
        branchSubscription?.();
        branchSubscription = null;
        currentBranchId = null;
        setUser({
          name: firebaseUser.displayName ?? '',
          email: firebaseUser.email ?? '',
          phone: '',
          role: null,
          branchId: null,
          active: false
        });
        setReady(true);
      });
    });

    return () => {
      authGeneration += 1;
      userSubscription?.();
      branchSubscription?.();
      unsubscribeAuth();
    };
  }, []);

  const register = async (name: string, email: string, password: string) => {
    const cleanName = name.trim();
    try {
      const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
      await updateProfile(credential.user, { displayName: cleanName });
      await setDoc(doc(db, 'users', credential.user.uid), {
        name: cleanName,
        email: email.trim().toLowerCase(),
        role: 'patient',
        createdAt: serverTimestamp()
      });
      await sendEmailVerification(credential.user);
      await signOut(auth);
      return null;
    } catch (error) {
      return authMessage(error);
    }
  };

  const login = async (email: string, password: string) => {
    try {
      const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
      if (!credential.user.emailVerified) {
        await signOut(auth);
        return 'Please verify your email first.';
      }
      return null;
    } catch (error) {
      const message = authMessage(error);
      if (error instanceof FirebaseError && error.code.startsWith('auth/')) {
        return `${message} (Firebase Auth code: ${error.code})`;
      }
      return message;
    }
  };

  const requestPasswordReset = async (email: string): Promise<ProfileResult> => {
    const cleanEmail = email.trim();
    if (!cleanEmail) return { error: 'Enter your Staff email address first.', notice: '' };
    try {
      await sendPasswordResetEmail(auth, cleanEmail);
      return { error: '', notice: 'If a Staff account exists for this email, Firebase will send a password reset link.' };
    } catch (error) {
      if (error instanceof FirebaseError && error.code === 'auth/user-not-found') {
        return { error: '', notice: 'If a Staff account exists for this email, Firebase will send a password reset link.' };
      }
      return { error: authMessage(error), notice: '' };
    }
  };

  const resendVerification = async (email: string, password: string): Promise<ProfileResult> => {
    try {
      const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
      if (credential.user.emailVerified) {
        await signOut(auth);
        return { error: '', notice: 'Your email already verified. You can log in now.' };
      }
      await sendEmailVerification(credential.user);
      await signOut(auth);
      return { error: '', notice: `A new verification link to ${email.trim()}.` };
    } catch (error) {
      return { error: authMessage(error), notice: '' };
    }
  };

  const loginWithGoogle = async () => {
    try {
      const credential = await signInWithPopup(auth, new GoogleAuthProvider());
      const reference = doc(db, 'users', credential.user.uid);
      const snapshot = await getDoc(reference);
      if (!snapshot.exists()) {
        await setDoc(reference, {
          name: credential.user.displayName ?? '',
          email: (credential.user.email ?? '').toLowerCase(),
          role: 'patient',
          createdAt: serverTimestamp()
        });
      }
      return null;
    } catch (error) {
      if (error instanceof FirebaseError && (error.code === 'auth/popup-closed-by-user' || error.code === 'auth/cancelled-popup-request')) return null;
      return authMessage(error);
    }
  };

  const logout = () => {
    void signOut(auth);
  };

  const saveContact = async (phone: string) => {
  const current = auth.currentUser;
  if (!current) return;
  const clean = phone.replace(/\D/g, '');
  try {
    await setDoc(doc(db, 'users', current.uid), { phone: clean }, { merge: true });
    setUser(existing => (existing ? { ...existing, phone: clean } : existing));
  } catch {
    return;
  }
};

  const updateProfileDetails = async (changes: ProfileDetails): Promise<ProfileResult> => {
    const current = auth.currentUser;
    if (!current) return { error: 'Please log in again.', notice: '' };

    const name = changes.name.trim();
    const phone = changes.phone.replace(/\D/g, '');
    if (!name) return { error: 'Name is required.', notice: '' };
    if (phone && (phone.length < 10 || phone.length > 11)) return { error: 'Contact number must be 10 to 11 digits.', notice: '' };

    try {
      await updateProfile(current, { displayName: name });
      await setDoc(doc(db, 'users', current.uid), { name, phone }, { merge: true });
      setUser(existing => existing ? { ...existing, name, email: current.email ?? '', phone } : existing);
      return { error: '', notice: 'Profile saved.' };
    } catch (error) {
      return { error: authMessage(error), notice: '' };
    }
  };

  const changePassword = async (changes: PasswordChange): Promise<ProfileResult> => {
    const current = auth.currentUser;
    if (!current?.email) return { error: 'Please log in again.', notice: '' };
    if (!current.providerData.some(item => item.providerId === 'password')) {
      return { error: 'This account does not use a password to sign in.', notice: '' };
    }
    if (!changes.currentPassword) return { error: 'Enter your current password.', notice: '' };
    if (changes.newPassword.length < 6) return { error: 'Password must be at least 6 characters.', notice: '' };

    try {
      await reauthenticateWithCredential(current, EmailAuthProvider.credential(current.email, changes.currentPassword));
      await updatePassword(current, changes.newPassword);
      return { error: '', notice: 'Your password has been changed.' };
    } catch (error) {
      if (error instanceof FirebaseError && (error.code === 'auth/invalid-credential' || error.code === 'auth/wrong-password')) {
        return { error: 'Current password is incorrect.', notice: '' };
      }
      return { error: authMessage(error), notice: '' };
    }
  };

  const passwordChangeAvailable = auth.currentUser?.providerData.some(item => item.providerId === 'password') ?? false;
  return <AuthContext.Provider value={{ user, passwordChangeAvailable, register, login, requestPasswordReset, loginWithGoogle, resendVerification, logout, updateProfileDetails, changePassword, saveContact }}>{ready ? children : null}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
