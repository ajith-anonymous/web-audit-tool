/**
 * Runs against the Firebase Emulator Suite (npm run test:integration from the repo root).
 * Proves that audit records are really written to Firestore and that Storage
 * uploads are verified against the stored object's metadata.
 */
import { describe, expect, it } from "vitest";

if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_STORAGE_EMULATOR_HOST) {
  throw new Error("Integration tests must run under `firebase emulators:exec` — refusing to touch a real project.");
}
process.env.FIREBASE_PROJECT_ID ??= process.env.GCLOUD_PROJECT ?? "demo-website-audit";
process.env.FIREBASE_STORAGE_BUCKET ??= `${process.env.FIREBASE_PROJECT_ID}.appspot.com`;

const { firestore, bucket } = await import("../src/lib/firebase.js");
const { FirestoreAuditRepository, AUDITS_COLLECTION } = await import("../src/services/auditRepository.js");
const { storagePaths, uploadVerified, signedReadUrl } = await import("../src/lib/storage.js");

describe("Firestore audit records", () => {
  it("creates audits/{id} with the expected shape and reads back a public view", async () => {
    const repo = new FirestoreAuditRepository(firestore());
    const { id, status } = await repo.create({
      websiteUrl: "https://shop.example.org/",
      hostname: "shop.example.org",
      resolvedAddresses: ["93.184.216.34"],
      requesterIpHash: "abc",
      userAgent: "vitest",
      retentionDays: 30,
    });
    expect(status).toBe("queued");

    const raw = (await firestore().collection(AUDITS_COLLECTION).doc(id).get()).data()!;
    expect(raw).toMatchObject({ websiteUrl: "https://shop.example.org/", status: "queued", pages: [], findings: [], reportPath: null, error: null });
    expect(raw.createdAt.toDate()).toBeInstanceOf(Date);
    expect(raw.expiresAt.toMillis()).toBeGreaterThan(Date.now() + 29 * 86_400_000);

    const view = await repo.getPublic(id);
    expect(view).toMatchObject({ id, status: "queued", progress: 9, currentStage: null });
    expect(view!.stages[0]).toMatchObject({ id: "validate", state: "completed" });
    expect(view!.stages.slice(1).every((s) => s.state === "pending")).toBe(true);
    expect(view).not.toHaveProperty("internal");
    expect(await repo.getPublic("AAAAAAAAAAAAAAAAAAAAAAAA")).toBeNull();

    // firestore.rules: an unauthenticated client (what a browser would be) can neither read nor list.
    const restBase = `http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${process.env.FIREBASE_PROJECT_ID}/databases/(default)/documents/${AUDITS_COLLECTION}`;
    expect((await fetch(`${restBase}/${id}`)).status).toBe(403);
    expect((await fetch(restBase)).status).toBe(403);
  });
});

describe("Storage uploads", () => {
  it("uploads to audits/{id}/screenshots/… and verifies size + md5", async () => {
    // 1x1 transparent PNG
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
    const path = storagePaths.screenshot("TESTAUDIT000000000000000", "homepage-mobile");
    expect(path).toBe("audits/TESTAUDIT000000000000000/screenshots/homepage-mobile.png");

    const up = await uploadVerified(path, png, "image/png");
    expect(up.bytes).toBe(png.length);
    const [exists] = await bucket().file(path).exists();
    expect(exists).toBe(true);

    const [downloaded] = await bucket().file(path).download();
    expect(downloaded.equals(png)).toBe(true);
    await expect(signedReadUrl(path)).rejects.toThrow(/emulator/);
  });

  it("storage.rules deny anonymous (browser) reads of screenshots", async () => {
    const path = storagePaths.screenshot("TESTAUDIT000000000000000", "homepage-mobile");
    const url = `http://${process.env.FIREBASE_STORAGE_EMULATOR_HOST}/v0/b/${process.env.FIREBASE_STORAGE_BUCKET}/o/${encodeURIComponent(path)}?alt=media`;
    expect((await fetch(url)).status).toBe(403);
  });

  it("refuses path injection through the audit id", () => {
    expect(() => storagePaths.report("../../secret")).toThrow();
  });
});
