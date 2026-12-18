import crypto from "crypto";
import { admin, db } from "@/lib/firebase/firebase-admin";

export function generateCSRFToken() {
  return crypto.randomBytes(32).toString("hex");
}

export async function storeCSRFToken(uid: string, token: string) {
  const expiresAt = Date.now() + 15 * 60_000;
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");

  await db
    .collection("csrfTokens")
    .doc(uid)
    .collection("tokens")
    .doc(tokenHash)
    .set({
      tokenHash,
      expiresAt,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
  return expiresAt;
}

export async function verifyCSRFToken(
  uid: string,
  cookie?: string,
  header?: string,
) {
  if (!cookie || !header) return false;
  if (!/^[0-9a-f]{64}$/.test(cookie)) return false;

  const cookieBuf = Buffer.from(cookie);
  const headerBuf = Buffer.from(header);
  if (cookieBuf.length !== headerBuf.length) {
    return false;
  }

  if (!crypto.timingSafeEqual(cookieBuf, headerBuf)) return false;

  const tokenHash = crypto.createHash("sha256").update(cookie).digest("hex");
  const snapshot = await db
    .collection("csrfTokens")
    .doc(uid)
    .collection("tokens")
    .doc(tokenHash)
    .get();
  const data = snapshot.data();
  if (
    !data ||
    typeof data.tokenHash !== "string" ||
    !/^[0-9a-f]{64}$/.test(data.tokenHash) ||
    typeof data.expiresAt !== "number" ||
    data.expiresAt <= Date.now()
  ) {
    return false;
  }

  const receivedHash = Buffer.from(tokenHash, "hex");
  const storedHash = Buffer.from(data.tokenHash, "hex");
  return (
    receivedHash.length === storedHash.length &&
    crypto.timingSafeEqual(receivedHash, storedHash)
  );
}