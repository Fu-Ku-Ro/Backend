import { App, cert, getApps, initializeApp } from 'firebase-admin/app';
import { getMessaging, Messaging } from 'firebase-admin/messaging';
import { getEnv } from './env';

let firebaseApp: App | null = null;

/**
 * Lazily initializes firebase-admin Messaging if credentials are configured.
 */
export function getFirebaseMessaging(): Messaging | null {
  const env = getEnv();
  if (!env.FIREBASE_PROJECT_ID || !env.FIREBASE_CLIENT_EMAIL || !env.FIREBASE_PRIVATE_KEY) {
    return null;
  }

  if (!firebaseApp) {
    const existing = getApps()[0];
    firebaseApp =
      existing ??
      initializeApp({
        credential: cert({
          projectId: env.FIREBASE_PROJECT_ID,
          clientEmail: env.FIREBASE_CLIENT_EMAIL,
          privateKey: env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n')
        })
      });
  }

  return getMessaging(firebaseApp);
}
