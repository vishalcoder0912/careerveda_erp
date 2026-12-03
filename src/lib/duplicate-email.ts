import { headerKey, normalizeSheetText } from "./sheet-quality";

/** Compare complete email addresses only; do not merge missing or malformed contacts. */
export function normalizedEmail(value: string): string {
  const email = normalizeSheetText(value);
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : "";
}

const emailHeaders = new Set([
  "email", "emailaddress", "emailid", "studentemail", "customeremail",
  "candidateemail", "registeredemail", "registeredemailaddress", "registeredemailid",
]);

export type EmailRow = { rowNumber: number; values: string[] };

/** Row 1 may be a real data row in a headerless intake tab. */
export function candidateEmailColumns(headers: string[], headerless = false): number[] {
  if (headerless) return [1];
  return headers.flatMap((header, index) => emailHeaders.has(headerKey(header)) ? [index] : []);
}

export function findDuplicateEmailRow(
  columns: number[],
  rows: EmailRow[],
  values: string[],
  editingRow?: number,
): number | null {
  const incoming = new Set(columns.map(column => normalizedEmail(values[column] ?? "")).filter(Boolean));
  if (!incoming.size) return null;
  const current = rows.find(row => row.rowNumber === editingRow);
  // Allow non-identity edits to historical duplicates, without allowing a new duplicate email.
  if (current) {
    for (const column of columns) {
      incoming.delete(normalizedEmail(current.values[column] ?? ""));
    }
  }
  if (!incoming.size) return null;
  return rows.find(row => row.rowNumber !== editingRow &&
    columns.some(column => incoming.has(normalizedEmail(row.values[column] ?? ""))))?.rowNumber ?? null;
}

/** A student may have several distinct course/intake enrollments. */
export function enrollmentEmailKey(email: string, course: string, month: string): string {
  const key = normalizedEmail(email);
  return key ? JSON.stringify([key, normalizeSheetText(course), normalizeSheetText(month)]) : "";
}

/** Existing duplicates are reviewed, not silently deleted or overwritten. */
export function duplicateKeyCounts<T>(rows: readonly T[], keyFor: (row: T) => string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const key = keyFor(row);
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return new Map([...counts].filter(([, count]) => count > 1));
}
