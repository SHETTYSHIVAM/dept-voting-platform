import { createHash } from "crypto";
import { NextRequest } from "next/server";
import { admin, db } from "@/lib/firebase/firebase-admin";
import {
  isAdmissionYearEligible,
  parseEligibleStudentEmail,
} from "@/lib/voter-identity";

export class ApiSecurityError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "ApiSecurityError";
  }
}

export interface VoterIdentity {
  uid: string;
  email: string;
  admissionYear: number;
  dept: string;
}

function getBearerToken(req: NextRequest) {
  const authorization = req.headers.get("authorization");
  const match = authorization?.match(/^Bearer\s+(.+)$/i);
  return match?.[1];
}

export async function requireVoter(req: NextRequest): Promise<VoterIdentity> {
  const token = getBearerToken(req);
  if (!token) throw new ApiSecurityError("Unauthorized", 401);

  let decoded: Awaited<ReturnType<ReturnType<typeof admin.auth>["verifyIdToken"]>>;
  try {
    decoded = await admin.auth().verifyIdToken(token, true);
  } catch {
    throw new ApiSecurityError("Unauthorized", 401);
  }

  const email = decoded.email;
  if (!email || decoded.email_verified !== true) {
    throw new ApiSecurityError("You are not eligible to vote.", 403);
  }

  const identity = parseEligibleStudentEmail(email);
  if (!identity) throw new ApiSecurityError("You are not eligible to vote.", 403);

  const profileSnap = await db.collection("users").doc(decoded.uid).get();
  if (!profileSnap.exists) {
    throw new ApiSecurityError("User account not found.", 404);
  }

  const profile = profileSnap.data();
  if (
    typeof profile?.email !== "string" ||
    profile.email.toLowerCase() !== identity.email ||
    profile?.dept !== identity.dept ||
    Number(profile?.admissionYear) !== identity.admissionYear
  ) {
    throw new ApiSecurityError("You are not eligible to vote.", 403);
  }

  return { uid: decoded.uid, ...identity };
}

export function requireElectionEligibility(
  election: FirebaseFirestore.DocumentData,
  voter: VoterIdentity,
) {
  if (!isAdmissionYearEligible(election.eligibleAdmissionYears, voter.admissionYear)) {
    throw new ApiSecurityError("You are not eligible to vote.", 403);
  }
}

export function assertElectionOpen(
  election: FirebaseFirestore.DocumentData,
  now: FirebaseFirestore.Timestamp = admin.firestore.Timestamp.now(),
) {
  if (election.isDeleted) {
    throw new ApiSecurityError("Election not found.", 404);
  }
  if (election.status !== "active") {
    throw new ApiSecurityError("Voting is not currently open.", 403);
  }
  if (
    !election.votingStartsAt ||
    !(election.votingStartsAt instanceof admin.firestore.Timestamp) ||
    now.toMillis() < election.votingStartsAt.toMillis()
  ) {
    throw new ApiSecurityError("Voting has not started yet.", 403);
  }
  if (
    !election.votingEndsAt ||
    !(election.votingEndsAt instanceof admin.firestore.Timestamp) ||
    now.toMillis() >= election.votingEndsAt.toMillis()
  ) {
    throw new ApiSecurityError("Voting period has ended.", 403);
  }
}

export async function consumeRateLimit(
  uid: string,
  action: string,
  limit: number,
  windowMs: number,
) {
  const now = Date.now();
  const windowStart = Math.floor(now / windowMs) * windowMs;
  const windowEnd = windowStart + windowMs;
  const docId = createHash("sha256")
    .update(`${uid}:${action}`)
    .digest("hex");
  const rateRef = db.collection("rateLimits").doc(docId);

  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(rateRef);
    const data = snapshot.data();
    const currentCount =
      data?.windowStart === windowStart ? Number(data.count) || 0 : 0;
    if (currentCount >= limit) {
      throw new ApiSecurityError("Too many requests. Please try again later.", 429);
    }

    transaction.set(rateRef, {
      count: currentCount + 1,
      windowStart,
      windowEnd,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
  });
}

export async function recordSecurityAuditEvent(
  action: string,
  uid?: string,
) {
  await db.collection("securityAuditLogs").add({
    ...(uid ? { uid } : {}),
    action,
    timestamp: admin.firestore.FieldValue.serverTimestamp(),
  });
}
