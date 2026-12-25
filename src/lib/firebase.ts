import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
  onAuthStateChanged,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

/**
 * Firebase is used for authentication only.
 *
 * All workspace data (leads, campaigns, inbox, settings) is stored in
 * PostgreSQL via the backend API — see `workspaceStorage.ts` and
 * `firestore.ts` (which despite its historical name now talks only to
 * PostgreSQL). There is deliberately no Firestore client here anymore.
 */
export const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);

export async function signInWorkspaceWithGoogle(): Promise<User> {
  return (await signInWithPopup(auth, new GoogleAuthProvider())).user;
}

export async function signOutWorkspace(): Promise<void> {
  await auth.signOut();
}

/** Firebase returns codes like `auth/wrong-password`; users need readable text. */
export function authErrorMessage(error: unknown): string {
  const code = typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code?: unknown }).code || '')
    : '';
  switch (code) {
    case 'auth/invalid-email':
      return 'That email address is not valid.';
    case 'auth/missing-password':
      return 'Enter your password.';
    case 'auth/weak-password':
      return 'Use at least 8 characters with a mix of letters and numbers.';
    case 'auth/email-already-in-use':
      return 'An account already exists for this email. Sign in instead.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Email or password is incorrect.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Wait a few minutes and try again.';
    case 'auth/user-disabled':
      return 'This account has been blocked by an administrator.';
    case 'auth/operation-not-allowed':
      return 'Email sign-in is disabled in Firebase. Enable Authentication → Sign-in method → Email/Password.';
    case 'auth/popup-closed-by-user':
      return 'Google sign-in was cancelled.';
    case 'auth/popup-blocked':
      return 'Your browser blocked the sign-in popup. Allow popups and try again.';
    default:
      return error instanceof Error ? error.message : 'Sign-in failed. Please try again.';
  }
}

export async function signInWorkspaceWithEmail(email: string, password: string): Promise<User> {
  return (await signInWithEmailAndPassword(auth, email.trim(), password)).user;
}

export async function registerWorkspaceWithEmail(
  email: string,
  password: string,
  displayName: string,
): Promise<User> {
  const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
  const name = displayName.trim();
  if (name) await updateProfile(credential.user, { displayName: name });
  return credential.user;
}

export async function sendWorkspacePasswordReset(email: string): Promise<void> {
  await sendPasswordResetEmail(auth, email.trim());
}

export { onAuthStateChanged };
