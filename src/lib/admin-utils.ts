import { NextRequest } from "next/server";
import { verifyAdmin } from "./firebase/firebase-admin";
import {
  ApiSecurityError,
  consumeRateLimit,
  recordSecurityAuditEvent,
} from "./api-security";


export async function requireAdmin(req: NextRequest) {
  const token = req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) throw new ApiSecurityError("Unauthorized", 401);

  const decoded = await verifyAdmin(token);
  if (!decoded) throw new ApiSecurityError("Forbidden", 403);

  if (!["GET", "HEAD", "OPTIONS"].includes(req.method.toUpperCase())) {
    await consumeRateLimit(decoded.uid, "admin-mutation", 30, 60_000);
    await recordSecurityAuditEvent(`admin_mutation:${req.method.toUpperCase()}`, decoded.uid);
  }
  return decoded;
}

export async function isAdmin(token: string) {
  return Boolean(await verifyAdmin(token));
}