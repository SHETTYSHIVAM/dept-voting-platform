import assert from "node:assert/strict";
import test from "node:test";
import {
  isAdmissionYearEligible,
  parseEligibleStudentEmail,
} from "../src/lib/voter-identity.ts";

test("parses regular AI student admission year and department", () => {
  assert.deepEqual(
    parseEligibleStudentEmail("student.24ai123@sode-edu.in"),
    {
      email: "student.24ai123@sode-edu.in",
      admissionYear: 2024,
      dept: "AI",
    },
  );
});

test("applies the diploma admission-year correction", () => {
  assert.deepEqual(
    parseEligibleStudentEmail("student.24mldip12@sode-edu.in"),
    {
      email: "student.24mldip12@sode-edu.in",
      admissionYear: 2023,
      dept: "ML",
    },
  );
});

test("rejects unsupported domains, formats, and departments", () => {
  assert.equal(parseEligibleStudentEmail("student.24ai123@example.com"), null);
  assert.equal(parseEligibleStudentEmail("student.24cs123@sode-edu.in"), null);
  assert.equal(parseEligibleStudentEmail("student@sode-edu.in"), null);
});

test("requires an explicit matching admission year", () => {
  assert.equal(isAdmissionYearEligible([2024, 2025], 2024), true);
  assert.equal(isAdmissionYearEligible([2024], 2023), false);
  assert.equal(isAdmissionYearEligible([], 2024), false);
  assert.equal(isAdmissionYearEligible(undefined, 2024), false);
});
