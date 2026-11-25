import { createHash } from "node:crypto";
import { AUDIT_ID_PATTERN } from "@website-audit/shared";
import { bucket } from "./firebase.js";
import { logger } from "./logger.js";

/** The only screenshot names the system will write — keeps paths predictable and un-injectable. */
export const SCREENSHOT_NAMES = [
  "homepage-mobile",
  "homepage-desktop",
  "collection-mobile",
  "collection-2-mobile",
  "product-mobile",
  "product-2-mobile",
  "product-3-mobile",
  "add-to-cart-mobile",
  "cart-mobile",
  "checkout-mobile",
] as const;
export type ScreenshotName = (typeof SCREENSHOT_NAMES)[number];

function assertAuditId(auditId: string) {
  if (!AUDIT_ID_PATTERN.test(auditId)) throw new Error(`Invalid audit id: ${auditId}`);
}

export const storagePaths = {
  screenshot(auditId: string, name: ScreenshotName) {
    assertAuditId(auditId);
    return `audits/${auditId}/screenshots/${name}.png`;
  },
  report(auditId: string) {
    assertAuditId(auditId);
    return `audits/${auditId}/reports/final-report.pdf`;
  },
};

export function isScreenshotName(s: string): s is ScreenshotName {
  return (SCREENSHOT_NAMES as readonly string[]).includes(s);
}

/** Read an object back (used to stream screenshots/PDFs through the API without public URLs). */
export async function readObject(path: string): Promise<Buffer | null> {
  const file = bucket().file(path);
  const [exists] = await file.exists();
  if (!exists) return null;
  const [buf] = await file.download();
  return buf;
}

export interface VerifiedUpload {
  path: string;
  bytes: number;
  md5: string;
  contentType: string;
}

/**
 * Upload a buffer and only resolve once the object's metadata in Storage
 * matches what we sent (size and MD5). Callers must not record an upload as
 * successful unless this resolves.
 */
export async function uploadVerified(path: string, data: Buffer, contentType: string): Promise<VerifiedUpload> {
  const md5 = createHash("md5").update(data).digest("base64");
  const file = bucket().file(path);
  await file.save(data, {
    resumable: false,
    contentType,
    validation: "md5",
    metadata: { cacheControl: "private, max-age=0, no-store" },
  });
  const [meta] = await file.getMetadata();
  const remoteSize = Number(meta.size);
  if (remoteSize !== data.length || (meta.md5Hash && meta.md5Hash !== md5)) {
    logger.error("storage verification failed", { path, localBytes: data.length, remoteSize, md5, remoteMd5: meta.md5Hash });
    throw new Error(`Upload verification failed for ${path}`);
  }
  logger.info("storage upload verified", { path, bytes: data.length });
  return { path, bytes: data.length, md5, contentType };
}

/**
 * Short-lived (default 15 min) V4 signed read link for a stored object. The bucket itself stays
 * private. Signing needs real service-account credentials, so this is unavailable on the emulator.
 */
export async function signedReadUrl(path: string, ttlSeconds = 15 * 60): Promise<string> {
  if (process.env.FIREBASE_STORAGE_EMULATOR_HOST) {
    throw new Error("Signed URLs are not available against the Storage emulator");
  }
  const [url] = await bucket().file(path).getSignedUrl({ version: "v4", action: "read", expires: Date.now() + ttlSeconds * 1000 });
  return url;
}
