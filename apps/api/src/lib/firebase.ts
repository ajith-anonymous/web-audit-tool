import { applicationDefault, cert, getApps, initializeApp, type App } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { env } from "../config/env.js";
import { logger } from "./logger.js";

let app: App | undefined;

/**
 * Initialise the Firebase Admin SDK once, with the service account found by config/env.ts.
 * With FIRESTORE_EMULATOR_HOST / FIREBASE_STORAGE_EMULATOR_HOST set, no credentials are needed.
 */
export function firebaseApp(): App {
  if (app) return app;
  const existing = getApps()[0];
  if (existing) return (app = existing);

  const { projectId, storageBucket, serviceAccount, credentialSource, usingEmulators } = env.firebase;
  if (!projectId) throw new Error("FIREBASE_PROJECT_ID is not set");
  if (!storageBucket) throw new Error("FIREBASE_STORAGE_BUCKET is not set");

  const credential = usingEmulators
    ? undefined
    : serviceAccount
      ? cert(serviceAccount as Parameters<typeof cert>[0])
      : applicationDefault();

  app = initializeApp({ projectId, storageBucket, ...(credential ? { credential } : {}) });
  logger.info("firebase initialised", { projectId, storageBucket, usingEmulators, credentialSource });
  return app;
}

let db: Firestore | undefined;
export function firestore(): Firestore {
  if (db) return db;
  db = getFirestore(firebaseApp());
  db.settings({ ignoreUndefinedProperties: true });
  return db;
}

export function bucket() {
  return getStorage(firebaseApp()).bucket();
}
