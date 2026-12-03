import { describe, expect, it } from "vitest";
import {
  customerRecordsFromTable,
  candidateEmailLayout,
  isCandidateIntakeTab,
  isCandidatePipelineHeaders,
  isCandidateSourceSheet,
  normalizeServiceAccountPrivateKey,
} from "@/lib/backend/google-sheets";

describe("candidate sheet detection", () => {
  it("recognizes a standard candidate pipeline", () => {
    expect(isCandidatePipelineHeaders(["Name", "Phone", "Mock Status"])).toBe(true);
    expect(
      isCandidatePipelineHeaders(["Customer Name", "Customer Email", "Customer Phone", "Course"]),
    ).toBe(false);
  });

  it("recognizes the two candidate intake tabs", () => {
    expect(isCandidateIntakeTab("Sheet7")).toBe(true);
    expect(isCandidateIntakeTab("sheet8")).toBe(true);
    expect(isCandidateIntakeTab("Sheet3")).toBe(false);
    expect(isCandidateIntakeTab("Sheet7", ["Assignment ID", "Candidate Name"])).toBe(false);
    expect(isCandidateIntakeTab("Sheet8", ["Share ID", "Candidate Name"])).toBe(false);
    expect(isCandidateIntakeTab("candidates_details", ["Customer Name", "Customer Email"])).toBe(
      true,
    );
  });

  it("offers only candidate pipelines and intake tabs as candidate sources", () => {
    expect(isCandidateSourceSheet("Sheet2", ["Name", "Phone", "Mock Status"])).toBe(true);
    expect(isCandidateSourceSheet("candidates_details", ["Customer Name", "Customer Email"])).toBe(
      true,
    );
    expect(isCandidateSourceSheet("Sheet9", ["Share ID", "Company Name"])).toBe(false);
    expect(isCandidateSourceSheet("HR Interviews", ["Interview ID", "Candidate Name"])).toBe(false);
    expect(isCandidateSourceSheet("Candidate Shares", ["Share ID", "Candidate Name"])).toBe(false);
    expect(isCandidateSourceSheet("Sheet7", ["Assignment ID", "Sync Status"])).toBe(false);
  });

  it("uses the correct candidate email column without blocking history records", () => {
    expect(candidateEmailLayout("Candidates", ["Name", "Phone", "Email", "Mock Status"]))
      .toEqual({ columns: [2], headerless: false });
    expect(candidateEmailLayout("Sheet7", ["Sample Student", "", "9900000001", "Course A", "June"]))
      .toEqual({ columns: [1], headerless: true });
    expect(candidateEmailLayout("Applications", ["Company Name", "Candidate Name", "Email"]))
      .toEqual({ columns: [], headerless: false });
  });

  it("normalizes a private key copied with literal newline escapes", () => {
    expect(normalizeServiceAccountPrivateKey("line-one\\nline-two")).toBe("line-one\nline-two");
  });
});

describe("customer sheet mapping", () => {
  it("reads the common student header variants without losing contact details", () => {
    expect(
      customerRecordsFromTable("Sheet7", {
        headers: ["Student Name", "Email Address", "Mobile Number", "Program Name", "Batch Month"],
        rows: [
          {
            rowNumber: 2,
            values: ["Aarav Sharma", "aarav@example.com", "9876543210", "ERP", "December"],
          },
        ],
      }),
    ).toEqual([
      {
        sheetName: "Sheet7",
        rowNumber: 2,
        name: "Aarav Sharma",
        email: "aarav@example.com",
        phone: "9876543210",
        course: "ERP",
        month: "December",
      },
    ]);
  });

  it("keeps the first row when an intake tab has no headers", () => {
    expect(
      customerRecordsFromTable("Sheet8", {
        headers: ["Aarav Sharma", "aarav@example.com", "9876543210", "ERP", "December"],
        rows: [],
      }),
    ).toMatchObject([{ rowNumber: 1, name: "Aarav Sharma", course: "ERP" }]);
  });
});
