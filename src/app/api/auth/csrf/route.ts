import { NextRequest, NextResponse } from "next/server";
import { generateCSRFToken, storeCSRFToken } from "@/lib/csrf";
import {
  ApiSecurityError,
  consumeRateLimit,
  recordSecurityAuditEvent,
  requireVoter,
} from "@/lib/api-security";

export async function GET(req: NextRequest) {
  try {
    const voter = await requireVoter(req);
    await consumeRateLimit(voter.uid, "csrf-issue", 10, 10 * 60_000);
    await recordSecurityAuditEvent("csrf_token_issued", voter.uid);

    const token = generateCSRFToken();
    const expiresAt = await storeCSRFToken(voter.uid, token);
    const res = NextResponse.json({ csrfToken: token });

    res.cookies.set("csrfToken", token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      path: "/",
      expires: new Date(expiresAt),
    });

    return res;
  } catch (error) {
    if (error instanceof ApiSecurityError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    const status =
      typeof error === "object" &&
      error !== null &&
      "status" in error &&
      typeof error.status === "number"
        ? error.status
        : 500;
    if (status === 500) console.error("[GET /api/auth/csrf]", error);
    return NextResponse.json({ error: "Unable to issue CSRF token" }, { status });
  }
}