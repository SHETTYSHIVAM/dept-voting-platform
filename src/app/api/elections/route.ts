// app/api/elections/route.ts
// Returns all non-draft elections visible to authenticated voters
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/firebase/firebase-admin";
import {
  ApiSecurityError,
  consumeRateLimit,
  requireVoter,
} from "@/lib/api-security";

export async function GET(req: NextRequest) {
  try {
    const voter = await requireVoter(req);
    await consumeRateLimit(voter.uid, "election-discovery", 30, 60_000);
    const userSnap = await db.collection("users").doc(voter.uid).get();

    // Fetch all elections that are not drafts (voter-visible) and not soft-deleted
    const snap = await db
      .collection("elections")
      .where("isDeleted", "==", false)
      .where("status", "!=", "draft")
      .orderBy("status")           // Firestore requires orderBy on inequality field
      .orderBy("votingStartsAt", "desc")
      .get();

    const elections = snap.docs.map((doc) => {
      const d = doc.data();
      return {
        id: doc.id,
        title: d.title,
        status: d.status,
        votingStartsAt: d.votingStartsAt?.toDate().toISOString() ?? null,
        votingEndsAt: d.votingEndsAt?.toDate().toISOString() ?? null,
        resultsPublished: d.resultsPublished ?? false,
        hasVoted: userSnap.data()?.hasVoted?.[doc.id] === true,
        eligibleAdmissionYears: d.eligibleAdmissionYears ?? [],
      };
    }).filter((election) =>
      Array.isArray(election.eligibleAdmissionYears) &&
      election.eligibleAdmissionYears.includes(voter.admissionYear)
    ).map((election) => ({
      id: election.id,
      title: election.title,
      status: election.status,
      votingStartsAt: election.votingStartsAt,
      votingEndsAt: election.votingEndsAt,
      resultsPublished: election.resultsPublished,
      hasVoted: election.hasVoted,
    }));

    return NextResponse.json({ elections });
  } catch (error) {
    if (error instanceof ApiSecurityError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[GET /api/elections]", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}