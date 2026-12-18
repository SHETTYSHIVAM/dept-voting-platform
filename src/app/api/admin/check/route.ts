import { NextRequest, NextResponse } from "next/server";
import { admin } from "@/lib/firebase/firebase-admin";

export async function GET(req: NextRequest) {
  const token = req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return NextResponse.json({ isAdmin: false }, { status: 401 });

  try {
    const decoded = await admin.auth().verifyIdToken(token, true);
    const isAdmin = decoded.admin === true;
    return NextResponse.json({
      isAdmin,
      role: isAdmin ? "admin" : "user",
    });
  } catch {
    return NextResponse.json({ isAdmin: false }, { status: 401 });
  }
}