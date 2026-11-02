import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../firebase-applet-config.json';

/**
 * Livestyle360 Browser Firebase Authentication Module.
 *
 * Architectural Policy (Option B Named-Database Architecture):
 * - All database reads and writes (editorial CMS, sponsored tasks, receipts, rate limits, and admin ledger)
 *   are mediated exclusively through the Express backend (`/api/public/*`, `/api/tasks/*`, `/api/receipts/*`, `/api/admin/*`),
 *   which connects to the named Firestore database (`ai-studio-livestyle360inde-6d1b7c5f-fb2c-4ed3-b626-ef5f30ee2f69`)
 *   using the GA `@google-cloud/firestore` server SDK.
 * - The browser never initializes the client Firestore SDK or performs direct client-side database reads or writes.
 * - Firebase Authentication remains in the browser solely for administrator Google sign-in and Firebase ID-token retrieval.
 */
const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

export const TARGET_GCP_PROJECT_ID = firebaseConfig.projectId;
export const TARGET_FIRESTORE_DATABASE_ID = firebaseConfig.firestoreDatabaseId;

export async function signInAdminWithGoogle(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutAdmin(): Promise<void> {
  await signOut(auth);
}

export { onAuthStateChanged, type User };
