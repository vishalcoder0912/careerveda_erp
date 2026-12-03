import { describe, expect, it } from "vitest";
import { candidateEmailColumns, duplicateKeyCounts, enrollmentEmailKey, findDuplicateEmailRow, normalizedEmail } from "./duplicate-email";

describe("email duplicate protection", () => {
  const columns = candidateEmailColumns(["Full Name", "Registered Email Address", "Phone"]);
  const rows = [
    { rowNumber: 2, values: ["Original", "Candidate@Example.test", "9999999999"] },
    { rowNumber: 3, values: ["Another", "other@example.test", "8888888888"] },
  ];

  it("detects the same email with different name, phone, casing and whitespace", () => {
    expect(findDuplicateEmailRow(columns, rows, ["Changed", " candidate@example.TEST ", "1111111111"])).toBe(2);
  });
  it("allows a different email and missing or malformed emails", () => {
    expect(findDuplicateEmailRow(columns, rows, ["New", "new@example.test"])).toBeNull();
    expect(findDuplicateEmailRow(columns, rows, ["New", ""])).toBeNull();
    expect(normalizedEmail("N/A")).toBe("");
  });
  it("allows editing the existing record but rejects changing another record to its email", () => {
    expect(findDuplicateEmailRow(columns, rows, ["Edited", "candidate@example.test"], 2)).toBeNull();
    expect(findDuplicateEmailRow(columns, rows, ["Edited", "candidate@example.test"], 3)).toBe(2);
  });
  it("checks headerless intake rows, including the first row", () => {
    expect(findDuplicateEmailRow(candidateEmailColumns([], true),
      [{ rowNumber: 1, values: ["Original", "candidate@example.test"] }],
      ["New", "CANDIDATE@example.test"])).toBe(1);
  });
  it("counts pre-existing duplicates but excludes missing emails", () => {
    expect([...duplicateKeyCounts(["A@b.test", "a@b.test", "", "", "z@b.test"], normalizedEmail)]).toEqual([["a@b.test", 2]]);
  });
  it("keeps separate courses and intake months distinct", () => {
    expect(enrollmentEmailKey("A@b.test", " Course ", "June")).toBe(enrollmentEmailKey("a@b.test", "course", "june"));
    expect(enrollmentEmailKey("a@b.test", "course", "July")).not.toBe(enrollmentEmailKey("a@b.test", "course", "June"));
    expect(enrollmentEmailKey("", "course", "June")).toBe("");
  });
});
