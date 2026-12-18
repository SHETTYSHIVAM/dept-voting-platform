import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/firebase/firebase-admin";
import {
  ApiSecurityError,
  assertElectionOpen,
  consumeRateLimit,
  recordSecurityAuditEvent,
  requireElectionEligibility,
  requireVoter,
} from "@/lib/api-security";

export async function GET(req: NextRequest) {
  try {
    const voter = await requireVoter(req);
    await consumeRateLimit(voter.uid, "ballot-read", 30, 60_000);
    await recordSecurityAuditEvent("ballot_retrieval", voter.uid);

    const electionId = new URL(req.url).searchParams.get("electionId");
    if (!electionId) {
      return NextResponse.json({ error: "Missing election ID" }, { status: 400 });
    }

    const electionRef = db.collection("elections").doc(electionId);
    const electionDoc = await electionRef.get();
    if (!electionDoc.exists) {
      return NextResponse.json({ error: "Election not found" }, { status: 404 });
    }

    const election = electionDoc.data()!;
    if (election.isDeleted) {
      return NextResponse.json({ error: "Election not found" }, { status: 404 });
    }
    requireElectionEligibility(election, voter);
    assertElectionOpen(election);

    const userSnap = await db.collection("users").doc(voter.uid).get();
    const lockSnap = await db
      .collection("voteLocks")
      .doc(`${voter.uid}_${electionId}`)
      .get();
    if (lockSnap.exists || userSnap.data()?.hasVoted?.[electionId] === true) {
      return NextResponse.json({ error: "You have already voted." }, { status: 409 });
    }

    const positionsSnap = await electionRef.collection("positions").get();
    const roles = (
      await Promise.all(
        positionsSnap.docs.map(async (positionDoc) => {
          const candidatesSnap = await positionDoc.ref
            .collection("candidates")
            .get();

          return {
            id: positionDoc.id,
            title: positionDoc.data().title,
            yearLabel: positionDoc.data().yearLabel ?? null,
            candidates: candidatesSnap.docs.map((candidateDoc) => ({
              id: candidateDoc.id,
              name: candidateDoc.data().name,
              usn: candidateDoc.data().usn ?? null,
            })),
          };
        }),
      )
    ).filter((position) => position.candidates.length > 1);

    return NextResponse.json({ roles });
  } catch (error) {
    if (error instanceof ApiSecurityError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[GET /api/ballot]", error);
    return NextResponse.json({ error: "Failed to load ballot" }, { status: 500 });
  }
}
