import { NextRequest, NextResponse } from "next/server";
import {
  ApiSecurityError,
  assertElectionOpen,
  consumeRateLimit,
  recordSecurityAuditEvent,
  requireElectionEligibility,
  requireVoter,
} from "@/lib/api-security";
import { verifyCSRFToken } from "@/lib/csrf";
import { db, admin } from "@/lib/firebase/firebase-admin";

type VoteErrorCode =
  | "ALREADY_VOTED"
  | "ELECTION_NOT_FOUND"
  | "INVALID_CANDIDATE"
  | "INVALID_POSITION"
  | "INCOMPLETE_BALLOT"
  | "USER_NOT_FOUND";

const VOTE_ERRORS: Record<VoteErrorCode, [string, number]> = {
  ALREADY_VOTED: ["You have already voted.", 409],
  ELECTION_NOT_FOUND: ["Election not found.", 404],
  INVALID_CANDIDATE: ["Invalid candidate selection.", 400],
  INVALID_POSITION: ["Invalid position in ballot.", 400],
  INCOMPLETE_BALLOT: ["Please vote for all positions.", 400],
  USER_NOT_FOUND: ["User account not found.", 404],
};

class VoteError extends Error {
  constructor(public readonly code: VoteErrorCode) {
    super(code);
  }
}

function isDocumentId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 1500 &&
    !value.includes("/") &&
    value !== "." &&
    value !== ".."
  );
}

export async function POST(req: NextRequest) {
  try {
    const origin = req.headers.get("origin");
    let isSameOrigin = false;
    if (origin) {
      try {
        isSameOrigin = new URL(origin).origin === req.nextUrl.origin;
      } catch {
        isSameOrigin = false;
      }
    }
    if (!isSameOrigin) {
      return NextResponse.json({ error: "Unexpected request origin" }, { status: 403 });
    }

    const voter = await requireVoter(req);
    const csrfCookie = req.cookies.get("csrfToken")?.value;
    const csrfHeader = req.headers.get("x-csrf-token") ?? undefined;
    if (!(await verifyCSRFToken(voter.uid, csrfCookie, csrfHeader))) {
      return NextResponse.json({ error: "Invalid or expired CSRF token" }, { status: 403 });
    }

    const body: unknown = await req.json();
    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      !isDocumentId((body as Record<string, unknown>).electionId) ||
      !(body as Record<string, unknown>).votes ||
      typeof (body as Record<string, unknown>).votes !== "object" ||
      Array.isArray((body as Record<string, unknown>).votes)
    ) {
      return NextResponse.json({ error: "Invalid ballot request" }, { status: 400 });
    }

    const { electionId, votes } = body as {
      electionId: string;
      votes: Record<string, unknown>;
    };
    const voteEntries = Object.entries(votes);
    if (
      voteEntries.length === 0 ||
      voteEntries.length > 64 ||
      voteEntries.some(
        ([positionId, candidateId]) =>
          !isDocumentId(positionId) || !isDocumentId(candidateId),
      )
    ) {
      return NextResponse.json({ error: "Invalid ballot request" }, { status: 400 });
    }

    await consumeRateLimit(voter.uid, "vote-submit", 5, 15 * 60_000);
    await recordSecurityAuditEvent("vote_submission_attempt");

    await db.runTransaction(async (transaction) => {
      const voteLockRef = db.collection("voteLocks").doc(`${voter.uid}_${electionId}`);
      const electionRef = db.collection("elections").doc(electionId);
      const userRef = db.collection("users").doc(voter.uid);
      const [lockSnap, electionSnap, userSnap] = await Promise.all([
        transaction.get(voteLockRef),
        transaction.get(electionRef),
        transaction.get(userRef),
      ]);

      if (!userSnap.exists) throw new VoteError("USER_NOT_FOUND");
      if (lockSnap.exists || userSnap.data()?.hasVoted?.[electionId] === true) {
        throw new VoteError("ALREADY_VOTED");
      }
      if (!electionSnap.exists) throw new VoteError("ELECTION_NOT_FOUND");

      const election = electionSnap.data()!;
      if (election.isDeleted) throw new VoteError("ELECTION_NOT_FOUND");
      requireElectionEligibility(election, voter);
      assertElectionOpen(election, admin.firestore.Timestamp.now());

      const positionsRef = electionRef.collection("positions");
      const positionsSnap = await transaction.get(positionsRef);
      const candidateSnapshots = await Promise.all(
        positionsSnap.docs.map((positionDoc) =>
          transaction.get(positionDoc.ref.collection("candidates")),
        ),
      );
      const contestedPositionIds = new Set(
        candidateSnapshots.flatMap((snapshot, index) =>
          snapshot.size > 1 ? [positionsSnap.docs[index].id] : [],
        ),
      );

      const submittedPositionIds = new Set(voteEntries.map(([id]) => id));
      for (const positionId of submittedPositionIds) {
        if (!contestedPositionIds.has(positionId)) {
          throw new VoteError("INVALID_POSITION");
        }
      }
      if (submittedPositionIds.size !== contestedPositionIds.size) {
        throw new VoteError("INCOMPLETE_BALLOT");
      }

      const selectedCandidates = voteEntries.map(([positionId, candidateId]) => {
        const positionIndex = positionsSnap.docs.findIndex(
          (positionDoc) => positionDoc.id === positionId,
        );
        const candidateSnapshot = candidateSnapshots[positionIndex];
        const candidateDoc = candidateSnapshot?.docs.find(
          (candidate) => candidate.id === candidateId,
        );
        if (!candidateDoc) throw new VoteError("INVALID_CANDIDATE");
        return { positionId, candidateId, candidateRef: candidateDoc.ref };
      });

      transaction.set(voteLockRef, {
        uid: voter.uid,
        electionId,
        timestamp: admin.firestore.FieldValue.serverTimestamp(),
      });

      selectedCandidates.forEach(({ positionId, candidateId }) => {
        transaction.set(db.collection("voteReceipts").doc(), {
          electionId,
          positionId,
          candidateId,
          timestamp: admin.firestore.FieldValue.serverTimestamp(),
        });
      });

      selectedCandidates.forEach(({ candidateRef }) => {
        transaction.update(candidateRef, {
          voteCount: admin.firestore.FieldValue.increment(1),
        });
      });

      transaction.update(userRef, {
        [`hasVoted.${electionId}`]: true,
        lastVotedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof VoteError) {
      const [message, status] = VOTE_ERRORS[error.code];
      return NextResponse.json({ error: message }, { status });
    }
    if (error instanceof ApiSecurityError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[POST /api/vote]", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
