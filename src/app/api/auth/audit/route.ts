import { NextRequest, NextResponse } from "next/server";
import {
  ApiSecurityError,
  consumeRateLimit,
  recordSecurityAuditEvent,
  requireVoter,
} from "@/lib/api-security";

export async function POST(req: NextRequest) {
  try {
    const voter = await requireVoter(req);
    await consumeRateLimit(voter.uid, "login-audit", 5, 15 * 60_000);
    await recordSecurityAuditEvent("voter_login", voter.uid);
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    if (error instanceof ApiSecurityError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[POST /api/auth/audit]", error);
    return NextResponse.json({ error: "Unable to record login event" }, { status: 500 });
  }
}
