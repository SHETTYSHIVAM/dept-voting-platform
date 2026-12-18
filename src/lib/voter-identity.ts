export interface VoterIdentityFromEmail {
  email: string;
  admissionYear: number;
  dept: string;
}

export function parseEligibleStudentEmail(
  email: string,
): VoterIdentityFromEmail | null {
  const normalizedEmail = email.toLowerCase();
  const regularMatch = normalizedEmail.match(
    /^[^.]+\.(\d{2})(ai|ml)\d{3}@sode-edu\.in$/,
  );
  const diplomaMatch = normalizedEmail.match(
    /^[^.]+\.(\d{2})(ai|ml)dip\d{2}@sode-edu\.in$/,
  );
  const match = regularMatch ?? diplomaMatch;
  if (!match) return null;

  return {
    email: normalizedEmail,
    admissionYear: Number(`20${match[1]}`) - (diplomaMatch ? 1 : 0),
    dept: match[2].toUpperCase(),
  };
}

export function isAdmissionYearEligible(
  eligibleYears: unknown,
  admissionYear: number,
): boolean {
  return (
    Array.isArray(eligibleYears) &&
    eligibleYears.includes(admissionYear)
  );
}
