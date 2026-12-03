import { HR_INTERVIEW_HEADERS } from "@/lib/hr-interviews";
import { parseMockSheet, resolveMockColumn, mockRowSnapshot, isMissingMockValue, type MockField } from "@/lib/mock-sheet";
import { getCollection } from "./mongo";
import { parseStudentSource, selectStudentSource, StudentSourceError, inspectStudentSource } from "@/lib/student-source";
import { distinctExactRows, matchSheetHeader, normalizeSheetText } from "@/lib/sheet-quality";
import type { SessionUser } from "./auth";
import { candidateEmailColumns, findDuplicateEmailRow } from "@/lib/duplicate-email";
import { AppError } from "./security";
import { withSheetWriteLock } from "./sheet-write-lock";

const SHEETS_SCOPES = ["https://www.googleapis.com/auth/spreadsheets"];
const CREDENTIAL_SOURCES = [
  "service-account-json",
  "service-account-base64",
  "service-account-file",
  "adc",
] as const;

type CredentialSource = (typeof CREDENTIAL_SOURCES)[number] | "invalid" | "none";

type ServiceAccountCredentials = {
  client_email: string;
  private_key: string;
};

type ResolvedCredentials = {
  source: CredentialSource;
  serviceAccountEmail: string | null;
  authOptions: {
    scopes: string[];
    credentials?: ServiceAccountCredentials;
    keyFile?: string;
  };
  setupHint: string | null;
};

export type SheetsStatus = {
  configured: boolean;
  spreadsheetId: string | null;
  sheetName: string;
  credentialsSource: CredentialSource;
  serviceAccountEmail: string | null;
  setupHint: string | null;
};

export type SheetRow = {
  rowNumber: number;
  values: string[];
};

function normalizeSpreadsheetId(value: string | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  const match = trimmed.match(/\/spreadsheets\/d\/([^/]+)/);
  return match?.[1] ?? trimmed;
}

function sheetName(): string {
  return process.env["GOOGLE_SHEETS_SHEET_NAME"]?.trim() || "Sheet1";
}

function resolveSheetName(override?: string | null): string {
  return override?.trim() || sheetName();
}

function a1SheetRange(name: string, cells: string): string {
  const escaped = name.replace(/'/g, "''");
  return `'${escaped}'!${cells}`;
}

export function normalizeServiceAccountPrivateKey(value: string): string {
  return value.replace(/\\n/g, "\n");
}

function parseServiceAccount(
  json: string,
  source: "service-account-json" | "service-account-base64" | "service-account-file",
): ResolvedCredentials {
  try {
    const parsed = JSON.parse(json) as { client_email?: string; private_key?: string };
    const clientEmail = parsed.client_email;
    const privateKey = parsed.private_key && normalizeServiceAccountPrivateKey(parsed.private_key);
    if (!clientEmail || !privateKey) {
      throw new Error("credentials must include client_email and private_key");
    }
    return {
      source,
      serviceAccountEmail: clientEmail,
      authOptions: {
        scopes: SHEETS_SCOPES,
        credentials: { client_email: clientEmail, private_key: privateKey },
      },
      setupHint: null,
    };
  } catch (error) {
    return {
      source: "invalid",
      serviceAccountEmail: null,
      authOptions: { scopes: SHEETS_SCOPES },
      setupHint: `Google service-account credentials are invalid: ${(error as Error).message}`,
    };
  }
}

function resolveCredentials(): ResolvedCredentials {
  const inline = process.env["GOOGLE_SERVICE_ACCOUNT_JSON"]?.trim();
  if (inline) return parseServiceAccount(inline, "service-account-json");

  const encoded = process.env["GOOGLE_SERVICE_ACCOUNT_BASE64"]?.trim();
  if (encoded) {
    return parseServiceAccount(
      Buffer.from(encoded, "base64").toString("utf8"),
      "service-account-base64",
    );
  }

  const keyFile = process.env["GOOGLE_APPLICATION_CREDENTIALS"]?.trim();
  if (keyFile) {
    return {
      source: "service-account-file",
      serviceAccountEmail: process.env["GOOGLE_SERVICE_ACCOUNT_EMAIL"]?.trim() || null,
      authOptions: { scopes: SHEETS_SCOPES, keyFile },
      setupHint: null,
    };
  }

  return {
    source: "adc",
    serviceAccountEmail: process.env["GOOGLE_SERVICE_ACCOUNT_EMAIL"]?.trim() || null,
    authOptions: { scopes: SHEETS_SCOPES },
    setupHint: null,
  };
}

function credentialHint(source: CredentialSource): string | null {
  if (source === "none") {
    return "Set GOOGLE_SERVICE_ACCOUNT_BASE64 (recommended), GOOGLE_SERVICE_ACCOUNT_JSON, or GOOGLE_APPLICATION_CREDENTIALS.";
  }
  if (source === "invalid")
    return "Fix the service-account credentials in the backend environment.";
  return null;
}

export function getSheetsStatus(): SheetsStatus {
  const spreadsheetId = normalizeSpreadsheetId(process.env["GOOGLE_SHEETS_SPREADSHEET_ID"]);
  const credentials = resolveCredentials();
  const name = sheetName();
  const configured =
    Boolean(spreadsheetId) &&
    CREDENTIAL_SOURCES.includes(credentials.source as (typeof CREDENTIAL_SOURCES)[number]);

  return {
    configured,
    spreadsheetId,
    sheetName: name,
    credentialsSource: credentials.source,
    serviceAccountEmail: credentials.serviceAccountEmail,
    setupHint: !spreadsheetId
      ? "Set GOOGLE_SHEETS_SPREADSHEET_ID."
      : credentialHint(credentials.source),
  };
}

function requireSheetsConfig() {
  const spreadsheetId = normalizeSpreadsheetId(process.env["GOOGLE_SHEETS_SPREADSHEET_ID"]);
  if (!spreadsheetId) throw new Error("Missing GOOGLE_SHEETS_SPREADSHEET_ID");

  const credentials = resolveCredentials();
  if (!CREDENTIAL_SOURCES.includes(credentials.source as (typeof CREDENTIAL_SOURCES)[number])) {
    throw new Error(credentials.setupHint ?? "Google Sheets credentials are not configured");
  }

  return { spreadsheetId, sheetName: sheetName(), credentials };
}

function friendlyError(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error);
  if (/permission|403|forbidden/i.test(message)) {
    return new Error("Access denied. Share the spreadsheet with the service account as Editor.");
  }
  if (/api has not been used|service is disabled|sheets api/i.test(message)) {
    return new Error("Google Sheets API is not enabled for this Google Cloud project.");
  }
  if (/default credentials|could not load|no credentials/i.test(message)) {
    return new Error(
      "Google credentials are missing. Configure a service account or ADC on the server.",
    );
  }
  if (/decoder routines|unsupported.*key|private key/i.test(message)) {
    return new Error(
      "Google service-account private key is invalid. Paste the original JSON or use GOOGLE_SERVICE_ACCOUNT_BASE64.",
    );
  }
  return new Error(message);
}

async function withFriendlyError<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if(error instanceof StudentSourceError)throw error;
    throw friendlyError(error);
  }
}

async function getSheetsClient(sheetOverride?: string | null) {
  const config = requireSheetsConfig();
  const { google } = await import("googleapis");
  const authOptions = { ...config.credentials.authOptions };

  if (authOptions.keyFile) {
    const keyFile = authOptions.keyFile;
    delete authOptions.keyFile;
    try {
      const { readFile } = await import("node:fs/promises");
      const json = await readFile(keyFile, "utf8");
      const parsed = parseServiceAccount(json, "service-account-file");
      if (parsed.source === "invalid")
        throw new Error(parsed.setupHint ?? "invalid service-account file");
      Object.assign(authOptions, parsed.authOptions);
    } catch (error) {
      throw new Error(`Could not read Google service-account file: ${(error as Error).message}`);
    }
  }

  const credentials = authOptions.credentials;
  const auth = credentials
    ? new google.auth.JWT({
        email: credentials.client_email,
        key: credentials.private_key,
        scopes: authOptions.scopes,
      })
    : new google.auth.GoogleAuth({ scopes: authOptions.scopes });
  const sheets = google.sheets({ version: "v4", auth });
  return { sheets, ...config, sheetName: resolveSheetName(sheetOverride) };
}

export type SheetTab = { name: string; sheetId: number | null };

export async function listSheetTabs(): Promise<{
  spreadsheetId: string;
  spreadsheetTitle: string | null;
  tabs: SheetTab[];
}> {
  return withFriendlyError(async () => {
    const { sheets, spreadsheetId } = await getSheetsClient();
    const response = await sheets.spreadsheets.get({
      spreadsheetId,
      fields: "properties.title,sheets.properties.title,sheets.properties.sheetId",
    });
    const tabs = (response.data.sheets ?? [])
      .map((sheet) => ({
        name: sheet.properties?.title ?? "",
        sheetId: sheet.properties?.sheetId ?? null,
      }))
      .filter((tab): tab is SheetTab => tab.name.length > 0);

    return {
      spreadsheetId,
      spreadsheetTitle: response.data.properties?.title ?? null,
      tabs,
    };
  });
}

export async function testSheetsConnection(sheetOverride?: string | null) {
  return withFriendlyError(async () => {
    const { sheets, spreadsheetId, sheetName: name } = await getSheetsClient(sheetOverride);
    const [metadata, values] = await Promise.all([
      sheets.spreadsheets.get({
        spreadsheetId,
        fields: "properties.title,sheets.properties.title",
      }),
      sheets.spreadsheets.values.get({
        spreadsheetId,
        range: a1SheetRange(name, "A1:Z1"),
      }),
    ]);

    return {
      success: true,
      spreadsheetTitle: metadata.data.properties?.title ?? null,
      spreadsheetId,
      sheetName: name,
      availableSheets: (metadata.data.sheets ?? [])
        .map((sheet) => sheet.properties?.title)
        .filter((title): title is string => Boolean(title)),
      tabs: (metadata.data.sheets ?? [])
        .map((sheet) => ({
          name: sheet.properties?.title ?? "",
          sheetId: sheet.properties?.sheetId ?? null,
        }))
        .filter((tab): tab is SheetTab => tab.name.length > 0),
      headerRow: (values.data.values ?? [])[0]?.map(String) ?? [],
    };
  });
}

function rowsFromValues(values: unknown[][]): { headers: string[]; rows: SheetRow[] } {
  const headers = (values[0] ?? []).map(value => String(value ?? ""));
  const rows = values.slice(1).map((row, index) => ({
    rowNumber: index + 2,
    values: Array.from({ length: Math.max(headers.length, row.length) }, (_, column) =>
      String(row[column] ?? ""),
    ),
  }));
  return { headers, rows };
}

export async function readSheetRows(
  limit: number | null = 200,
  sheetOverride?: string | null,
): Promise<{ headers: string[]; rows: SheetRow[]; range: string | null; sheetName: string }> {
  return withFriendlyError(async () => {
    const { sheets, spreadsheetId, sheetName: name } = await getSheetsClient(sheetOverride);
    const range =
      limit === null ? "A:ZZ" : `A1:Z${Math.min(Math.max(Math.trunc(limit), 1), 500) + 1}`;
    const response = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: a1SheetRange(name, range),
    });
    const { headers, rows } = rowsFromValues((response.data.values ?? []) as unknown[][]);
    return { headers, rows, range: response.data.range ?? null, sheetName: name };
  });
}

async function readSheetTables(
  sheetNames: string[],
  limit: number | null,
): Promise<Array<{ headers: string[]; rows: SheetRow[] }>> {
  if (sheetNames.length === 0) return [];
  const { sheets, spreadsheetId } = await getSheetsClient();
  const range = limit === null ? "A:ZZ" : `A1:Z${Math.min(Math.max(Math.trunc(limit), 1), 500) + 1}`;
  const response = await sheets.spreadsheets.values.batchGet({
    spreadsheetId,
    ranges: sheetNames.map((name) => a1SheetRange(name, range)),
  });
  return sheetNames.map((_, index) => {
    const values = (response.data.valueRanges?.[index]?.values ?? []) as unknown[][];
    return rowsFromValues(values);
  });
}

/** Only person register tabs enforce one email per row. Application and
 * interview history can legitimately contain repeated participants. */
export function candidateEmailLayout(name: string, headers: string[]) {
  const hasHistoryColumns = headers.some(header =>
    /^(company name|company|app id|application id|interview id|assignment id|share id)$/i.test(header.trim()));
  const knownIntake = CANDIDATE_INTAKE_TABS.some(tab => rowKey(tab) === rowKey(name));
  const hasNamedColumns = ["Name", "Email", "Phone", "Phn no", "Course", "Month"].some(label =>
    findHeaderIndex(headers, label) >= 0) || candidateEmailColumns(headers).length > 0;
  const headerless = knownIntake && !hasHistoryColumns && !hasNamedColumns && headers.length > 0;
  const columns = candidateEmailColumns(headers, headerless);
  const isRegister = !hasHistoryColumns && (isCandidateSourceSheet(name, headers) ||
    (findHeaderIndex(headers, "Name") >= 0 && columns.length > 0));
  return { columns: isRegister ? columns : [], headerless };
}

async function guardCandidateEmailWrite<T>(
  values: string[],
  sheetOverride: string | null | undefined,
  editingRow: number | undefined,
  write: () => Promise<T>,
): Promise<T> {
  const sample = await readSheetRows(1, sheetOverride);
  if (!candidateEmailLayout(sample.sheetName, sample.headers).columns.length) return write();
  const key = JSON.stringify([requireSheetsConfig().spreadsheetId, sample.sheetName.toLowerCase()]);
  return withSheetWriteLock(key, async () => {
    const table = await readSheetRows(null, sample.sheetName);
    const { columns, headerless } = candidateEmailLayout(table.sheetName, table.headers);
    if (!columns.length) throw new AppError("Candidate sheet columns changed. Refresh and retry.", 409);
    const rows = headerless ? [{ rowNumber: 1, values: table.headers }, ...table.rows] : table.rows;
    const duplicate = findDuplicateEmailRow(columns, rows, values, editingRow);
    if (duplicate !== null) {
      throw new AppError("Duplicate email: a candidate already exists on row " + duplicate +
        ". Open the existing candidate instead of adding another record.", 409);
    }
    return write();
  });
}

export async function appendSheetRow(values: string[], sheetOverride?: string | null) {
  return guardCandidateEmailWrite(values, sheetOverride, undefined, () => withFriendlyError(async () => {
    const { sheets, spreadsheetId, sheetName: name } = await getSheetsClient(sheetOverride);
    const response = await sheets.spreadsheets.values.append({
      spreadsheetId,
      range: a1SheetRange(name, "A:Z"),
      valueInputOption: "RAW",
      insertDataOption: "INSERT_ROWS",
      requestBody: { values: [values] },
    });
    invalidatePipelineDiscoveryCache();
    return {
      updatedRange: response.data.updates?.updatedRange ?? null,
      updatedRows: response.data.updates?.updatedRows ?? 0,
      sheetName: name,
    };
  }));
}

export async function updateSheetRow(
  rowNumber: number,
  values: string[],
  sheetOverride?: string | null,
) {
  return guardCandidateEmailWrite(values, sheetOverride, rowNumber, () => withFriendlyError(async () => {
    const { sheets, spreadsheetId, sheetName: name } = await getSheetsClient(sheetOverride);
    const response = await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: a1SheetRange(name, `A${rowNumber}:Z${rowNumber}`),
      valueInputOption: "RAW",
      requestBody: { values: [values] },
    });
    invalidatePipelineDiscoveryCache();
    return {
      updatedRange: response.data.updatedRange ?? null,
      updatedRows: response.data.updatedRows ?? 0,
      sheetName: name,
    };
  }));
}

export type ApplicationRowIdentity = {
  sheetName: string;
  headers: string[];
  values: string[];
  appId: string;
  candidateId: string;
  candidateName: string;
  companyName: string;
};

export async function getApplicationRow(
  rowNumber: number,
  sheetOverride?: string | null,
): Promise<ApplicationRowIdentity | null> {
  const sheetName = sheetOverride?.trim() || (await discoverPipelineSheets()).names.applications;
  const data = await readSheetRows(null, sheetName);
  const row = data.rows.find((entry) => entry.rowNumber === rowNumber);
  if (!row) return null;
  const isApplicationTab =
    data.headers.some((header) => normalizeHeader(header).includes("candidate name")) &&
    (data.headers.some((header) => normalizeHeader(header) === "interview stage") ||
      data.headers.some((header) => normalizeHeader(header).includes("call status")));
  if (!isApplicationTab) return null;
  const appIdIndex = findHeaderIndex(data.headers, "App ID");
  const candidateIdIndex = findHeaderIndex(data.headers, "Candidate ID");
  const candidateNameIndex = findHeaderIndex(data.headers, "Candidate Name");
  const companyNameIndex = findHeaderIndex(data.headers, "Company Name");
  return {
    sheetName,
    headers: data.headers,
    values: row.values,
    appId: cell(row, appIdIndex),
    candidateId: cell(row, candidateIdIndex),
    candidateName: cell(row, candidateNameIndex),
    companyName: cell(row, companyNameIndex),
  };
}

export type ApplicationFeedbackUpdate = {
  rowNumber: number;
  callFeedback?: string | undefined;
  callStatus?: string | undefined;
  nextAction?: string | undefined;
};

export async function updateApplicationFeedback(
  data: ApplicationFeedbackUpdate,
  sheetOverride?: string | null,
) {
  return withFriendlyError(async () => {
    const current = await getApplicationRow(data.rowNumber, sheetOverride);
    if (!current) throw new Error("That application row was not found in the applications tab");
    if (findHeaderIndex(current.headers, "Call Feedback") < 0) {
      throw new Error("This tab has no Call Feedback column, so feedback cannot be saved here");
    }
    const values = Array.from({ length: 26 }, (_, index) => current.values[index] ?? "");
    const setCellValue = (label: string, value: string | undefined) => {
      if (value !== undefined) {
        const index = findHeaderIndex(current.headers, label);
        if (index >= 0 && index < values.length) values[index] = value;
      }
    };
    setCellValue("Call Feedback", data.callFeedback);
    setCellValue("Call Status", data.callStatus);
    setCellValue("Next Action", data.nextAction);
    const result = await updateSheetRow(data.rowNumber, values, current.sheetName);
    return { ...result, rowNumber: data.rowNumber };
  });
}

export async function readAllSheetTabs(limit = 200) {
  const metadata = await listSheetTabs();
  const sheets = await Promise.all(
    metadata.tabs.map(async (tab) => {
      try {
        const data = await readSheetRows(limit, tab.name);
        return {
          sheetName: tab.name,
          headers: data.headers,
          rowCount: data.rows.length,
          error: null as string | null,
        };
      } catch (error) {
        return {
          sheetName: tab.name,
          headers: [] as string[],
          rowCount: 0,
          error: friendlyError(error).message,
        };
      }
    }),
  );
  return {
    spreadsheetId: metadata.spreadsheetId,
    spreadsheetTitle: metadata.spreadsheetTitle,
    sheets,
  };
}

/* -------------------------------------------------------------------------- */
/* Candidate & company interview pipeline                                      */
/* -------------------------------------------------------------------------- */

export const SHEET_TEMPLATE_HEADERS = {
  blank: [] as string[],
  candidates: [
    "Name",
    "Phone",
    "Email",
    "Role",
    "Mock Date",
    "Mock Interviewer",
    "Mock Score",
    "Mock Feedback",
    "Mock Status",
    "Total Applied",
    "Offers",
  ],
  companies: [
    "Company Name",
    "Role",
    "Company Status",
    "Open Positions",
    "Total Applied",
    "Shortlisted",
    "Interviews Scheduled",
    "Selected",
  ],
  applications: [
    "Candidate Name",
    "Phone",
    "Company Name",
    "Applied Date",
    "Interview Stage",
    "Interview Date",
    "Reschedule Count",
    "Call Status",
    "Call Feedback",
    "Email Sent",
    "Last Follow-up",
    "Next Action",
  ],
} as const;

export type SheetTemplate = keyof typeof SHEET_TEMPLATE_HEADERS;

export type PipelineSheetNames = {
  candidates: string;
  companies: string;
  applications: string;
  reschedules: string;
  assignments: string;
  students: string;
};

export type CandidateApplication = {
  rowNumber: number;
  sheetName: string;
  feedbackSupported: boolean;
  appId: string;
  candidateId: string;
  candidateName: string;
  companyId: string;
  companyName: string;
  appliedDate: string;
  stage: string;
  interviewDate: string;
  rescheduleCount: number;
  callStatus: string;
  callFeedback: string;
  emailSent: string;
  lastFollowUp: string;
  nextAction: string;
  syncStatus: string;
};

export type CandidateDetail = {
  candidateId: string;
  rowNumber: number;
  name: string;
  phone: string;
  email: string;
  role: string;
  mockDate: string;
  mockInterviewer: string;
  mockScore: string;
  mockFeedback: string;
  mockStatus: string;
  companiesApplied: number;
  offers: number;
  reschedules: number;
  sheetTotalApplied: string;
  applications: CandidateApplication[];
};

export type CompanySummary = {
  companyId: string;
  rowNumber: number;
  sheetName: string;
  name: string;
  role: string;
  status: string;
  openPositions: string;
  notified: string;
  appliedCount: number;
  shortlisted: number;
  interviewsScheduled: number;
  selected: number;
};

export type PipelineOverview = {
  spreadsheetId: string;
  spreadsheetTitle: string | null;
  sheetNames: PipelineSheetNames;
  candidates: CandidateDetail[];
  companies: CompanySummary[];
  stats: {
    totalCandidates: number;
    mockPassed: number;
    companiesApplied: number;
    totalApplications: number;
    offers: number;
    pendingFollowUps: number;
    totalReschedules: number;
    pendingAppSyncs: number;
  };
  generatedAt: string;
};

function normalizeHeader(value: string): string {
  return normalizeSheetText(value);
}

export function isCandidatePipelineHeaders(headers: string[]): boolean {
  return ["Name", "Mock Status"].every((label) =>
    headers.some((header) => normalizeHeader(header).includes(normalizeHeader(label))),
  );
}

export const CANDIDATE_INTAKE_TABS = ["Sheet7", "Sheet8"] as const;

export function isCandidateIntakeTab(sheetName: string, headers: string[] = []): boolean {
  if (headers.some((header) => ["assignment id", "share id"].includes(normalizeHeader(header)))) {
    return false;
  }
  if (["Name", "Phn no", "Course", "Month", "Calling status", "Interview status"].every(label => headers.some(header => normalizeHeader(header) === normalizeHeader(label)))) return true;
  if (["Customer Name", "Customer Email"].every((label) => findHeaderIndex(headers, label) >= 0)) {
    return true;
  }
  return CANDIDATE_INTAKE_TABS.some((tab) => rowKey(tab) === rowKey(sheetName));
}

/** A worksheet can be the Candidates source only if it is a pipeline or an intake tab. */
export function isCandidateSourceSheet(sheetName: string, headers: string[] = []): boolean {
  return isCandidatePipelineHeaders(headers) || isCandidateIntakeTab(sheetName, headers);
}

// Intake tabs may be headerless. Their columns are name, email, phone, course, month.
function candidateTableFromIntake(
  table: { headers: string[]; rows: SheetRow[] },
): { headers: string[]; rows: SheetRow[] } {
  const name = findHeaderIndex(table.headers, "Name");
  const email = findHeaderIndex(table.headers, "Email");
  const phone = findHeaderIndex(table.headers, "Phone") >= 0 ? findHeaderIndex(table.headers, "Phone") : findHeaderIndex(table.headers, "Phn no");
  const course = findHeaderIndex(table.headers, "Course");
  const month = findHeaderIndex(table.headers, "Month");
  const hasHeader = [name, email, phone, course, month].some((index) => index >= 0);
  const sourceRows = hasHeader
    ? table.rows
    : [{ rowNumber: 1, values: table.headers }, ...table.rows];
  const indexes = hasHeader ? [name, email, phone, course, month] : [0, 1, 2, 3, 4];

  return {
    headers: ["Name", "Email", "Phone", "Role", "Month", "Mock Date", "Mock Feedback", "Mock Status"],
    rows: sourceRows.map((row) => ({
      rowNumber: row.rowNumber,
      values: [...indexes, ...["Booked Date", "Feedback", "Interview status"].map(label => findHeaderIndex(table.headers, label))].map((index) => (index >= 0 ? row.values[index] ?? "" : "")),
    })),
  };
}

function findHeaderIndex(headers: string[], label: string): number {
  return matchSheetHeader(headers, label);
}

function cell(row: SheetRow, index: number): string {
  return index >= 0 ? (row.values[index] ?? "").trim() : "";
}

function rowKey(value: string): string {
  return value.trim().toUpperCase();
}

type IdIndex<T> = {
  exact: Map<string, T>;
  folded: Map<string, string[]>;
};

function buildIdIndex<T>(entries: Array<{ id: string; value: T }>): IdIndex<T> {
  const exact = new Map<string, T>();
  const ambiguous = new Set<string>();
  const folded = new Map<string, string[]>();
  for (const entry of entries) {
    const id = entry.id.trim();
    if (!id) continue;
    if (exact.has(id)) ambiguous.add(id);
    exact.set(id, entry.value);
    const foldedId = rowKey(id);
    const ids = folded.get(foldedId) ?? [];
    if (!ids.includes(id)) ids.push(id);
    folded.set(foldedId, ids);
  }
  for (const id of ambiguous) exact.delete(id);
  return { exact, folded };
}

function resolveId<T>(index: IdIndex<T>, id: string): T | undefined {
  const trimmed = id.trim();
  if (!trimmed) return undefined;
  if (index.exact.has(trimmed)) return index.exact.get(trimmed);
  const matches = index.folded.get(rowKey(trimmed));
  const match = matches?.[0];
  return matches?.length === 1 && match ? index.exact.get(match) : undefined;
}

function toCount(value: string | number | undefined): number {
  const parsed = Number(typeof value === "string" ? value.replace(/,/g, "") : value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : 0;
}

function columnLetter(index: number): string {
  let remaining = index + 1;
  let letters = "";
  while (remaining > 0) {
    remaining -= 1;
    letters = String.fromCharCode(65 + (remaining % 26)) + letters;
    remaining = Math.floor(remaining / 26);
  }
  return letters;
}

async function safeReadRows(
  sheetName: string,
  limit: number | null,
): Promise<{ headers: string[]; rows: SheetRow[] }> {
  try {
    const data = await readSheetRows(limit, sheetName);
    return { headers: data.headers, rows: data.rows };
  } catch {
    return { headers: [], rows: [] };
  }
}

type PipelineDiscovery = {
  spreadsheetId: string;
  spreadsheetTitle: string | null;
  tabs: SheetTab[];
  candidateTabs: SheetTab[];
  names: PipelineSheetNames;
};

let pipelineDiscoveryCache: { value: PipelineDiscovery; expiresAt: number } | null = null;

export function invalidatePipelineDiscoveryCache() {
  pipelineDiscoveryCache = null;
}

async function discoverPipelineSheetsUncached(): Promise<PipelineDiscovery> {
  const metadata = await listSheetTabs();
  const { sheets, spreadsheetId } = await getSheetsClient();
  const headerResponse = await sheets.spreadsheets.values.batchGet({
    spreadsheetId,
    ranges: metadata.tabs.map((tab) => a1SheetRange(tab.name, "A1:Z1")),
  });
  const samples = metadata.tabs.map((tab, index) => ({
    name: tab.name,
    headers: (headerResponse.data.valueRanges?.[index]?.values?.[0] ?? []).map(String),
  }));

  const pick = (labels: string[], fallback: string): string => {
    const match = samples.find((sample) =>
      labels.every((label) =>
        sample.headers.some((header) => normalizeHeader(header).includes(normalizeHeader(label))),
      ),
    );
    if (match) return match.name;
    return metadata.tabs.some((tab) => tab.name === fallback)
      ? fallback
      : (metadata.tabs[0]?.name ?? fallback);
  };

  const candidateTabs = metadata.tabs.filter((tab) =>
    samples.some(
      (sample) => sample.name === tab.name && isCandidateSourceSheet(sample.name, sample.headers),
    ),
  );

  return {
    spreadsheetId,
    spreadsheetTitle: metadata.spreadsheetTitle,
    tabs: metadata.tabs,
    candidateTabs,
    names: {
      candidates:
        samples.find((sample) => isCandidatePipelineHeaders(sample.headers))?.name ??
        samples.find((sample) => isCandidateIntakeTab(sample.name, sample.headers))?.name ??
        pick(["Name", "Mock Status"], "Sheet2"),
      companies: pick(["Company Name", "Company Status"], "Sheet3"),
      applications: pick(["Candidate Name", "Interview Stage"], "Sheet4"),
      reschedules: pick(["Log ID", "New Date"], "Sheet5"),
      assignments: pick(["Assignment ID", "Sync Status"], "Sheet6"),
      students: pick(["Customer Name", "Customer Email"], "Sheet7"),
    },
  };
}

export async function discoverPipelineSheets(): Promise<PipelineDiscovery> {
  const cached = pipelineDiscoveryCache;
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const value = await discoverPipelineSheetsUncached();
  pipelineDiscoveryCache = { value, expiresAt: Date.now() + 5_000 };
  return value;
}

export async function listCandidateSourceTabs(): Promise<SheetTab[]> {
  const discovery = await discoverPipelineSheets();
  return discovery.candidateTabs;
}

export async function getPipelineOverview(
  limit: number | null = null,
  candidateSheetOverride?: string | null,
): Promise<PipelineOverview> {
  return withFriendlyError(async () => {
    const discovery = await discoverPipelineSheets();
    const requestedSheet = candidateSheetOverride?.trim();
    if (requestedSheet && !discovery.tabs.some((tab) => tab.name === requestedSheet)) {
      throw new Error(`Sheet tab "${requestedSheet}" was not found in this spreadsheet`);
    }
    const names = {
      ...discovery.names,
      candidates: requestedSheet || discovery.names.candidates,
    };
    const emptyTable = { headers: [] as string[], rows: [] as SheetRow[] };
    const [
      candidateTable = emptyTable,
      companyTable = emptyTable,
      applicationTable = emptyTable,
      rescheduleTable = emptyTable,
      assignmentTable = emptyTable,
    ] = await readSheetTables(
      [names.candidates, names.companies, names.applications, names.reschedules, names.assignments],
      limit,
    );
    const intake = !isCandidatePipelineHeaders(candidateTable.headers) &&
      isCandidateIntakeTab(names.candidates, candidateTable.headers);
    const normalizedCandidateTable = intake
      ? candidateTableFromIntake(candidateTable)
      : candidateTable;
    if (
      requestedSheet &&
      !intake &&
      !isCandidatePipelineHeaders(normalizedCandidateTable.headers)
    ) {
      throw new Error(
        `The "${requestedSheet}" tab is not a candidate pipeline. Choose a candidate master or HR intake tab with recognized identity and interview columns.`,
      );
    }

    const idx = {
      candidateId: findHeaderIndex(normalizedCandidateTable.headers, "Candidate ID"),
      candidateName: findHeaderIndex(normalizedCandidateTable.headers, "Name"),
      candidatePhone: findHeaderIndex(normalizedCandidateTable.headers, "Phone"),
      candidateEmail: findHeaderIndex(normalizedCandidateTable.headers, "Email"),
      candidateRole: findHeaderIndex(normalizedCandidateTable.headers, "Role"),
      mockDate: findHeaderIndex(normalizedCandidateTable.headers, "Mock Date"),
      mockInterviewer: findHeaderIndex(normalizedCandidateTable.headers, "Mock Interviewer"),
      mockScore: findHeaderIndex(normalizedCandidateTable.headers, "Mock Score"),
      mockFeedback: findHeaderIndex(normalizedCandidateTable.headers, "Mock Feedback"),
      mockStatus: findHeaderIndex(normalizedCandidateTable.headers, "Mock Status"),
      sheetTotalApplied: findHeaderIndex(normalizedCandidateTable.headers, "Total Applied"),
    };
    const companyIdx = {
      companyId: findHeaderIndex(companyTable.headers, "Company ID"),
      companyName: findHeaderIndex(companyTable.headers, "Company Name"),
      role: findHeaderIndex(companyTable.headers, "Role"),
      status: findHeaderIndex(companyTable.headers, "Company Status"),
      openPositions: findHeaderIndex(companyTable.headers, "Open Positions"),
      notified: findHeaderIndex(companyTable.headers, "New Company Notified"),
    };
    const appIdx = {
      appId: findHeaderIndex(applicationTable.headers, "App ID"),
      candidateId: findHeaderIndex(applicationTable.headers, "Candidate ID"),
      candidateName: findHeaderIndex(applicationTable.headers, "Candidate Name"),
      companyId: findHeaderIndex(applicationTable.headers, "Company ID"),
      companyName: findHeaderIndex(applicationTable.headers, "Company Name"),
      appliedDate: findHeaderIndex(applicationTable.headers, "Applied Date"),
      stage: findHeaderIndex(applicationTable.headers, "Interview Stage"),
      interviewDate: findHeaderIndex(applicationTable.headers, "Interview Date"),
      rescheduleCount: findHeaderIndex(applicationTable.headers, "Reschedule Count"),
      callStatus: findHeaderIndex(applicationTable.headers, "Call Status"),
      callFeedback: findHeaderIndex(applicationTable.headers, "Call Feedback"),
      emailSent: findHeaderIndex(applicationTable.headers, "Email Sent"),
      lastFollowUp: findHeaderIndex(applicationTable.headers, "Last Follow-up"),
      nextAction: findHeaderIndex(applicationTable.headers, "Next Action"),
    };
    const logIdx = {
      appId: findHeaderIndex(rescheduleTable.headers, "App ID"),
      candidateName: findHeaderIndex(rescheduleTable.headers, "Candidate Name"),
      companyName: findHeaderIndex(rescheduleTable.headers, "Company Name"),
    };
    const assignmentIdx = {
      candidateId: findHeaderIndex(assignmentTable.headers, "Candidate ID"),
      candidateName: findHeaderIndex(assignmentTable.headers, "Candidate Name"),
      companyId: findHeaderIndex(assignmentTable.headers, "Company ID"),
      companyName: findHeaderIndex(assignmentTable.headers, "Company Name"),
      syncStatus: findHeaderIndex(assignmentTable.headers, "Sync Status"),
    };

    // IDs are optional now. Rows without an ID are matched by name so the
    // pipeline keeps working after the ID columns are removed from the sheet.
    const candidateKeyFor = (row: SheetRow) =>
      cell(row, idx.candidateId).trim() || rowKey(cell(row, idx.candidateName));
    const companyKeyFor = (row: SheetRow) =>
      cell(row, companyIdx.companyId).trim() || rowKey(cell(row, companyIdx.companyName));

    const companyIndex = buildIdIndex(
      companyTable.rows.map((row) => {
        const id = companyKeyFor(row);
        return { id, value: { id, name: cell(row, companyIdx.companyName) } };
      }),
    );
    const candidateIndex = buildIdIndex(
      normalizedCandidateTable.rows.map((row) => {
        const id = candidateKeyFor(row);
        return { id, value: { id, name: cell(row, idx.candidateName) } };
      }),
    );
    // Sheet edits made by hand often fill Candidate Name/Company Name but leave
    // the ID columns blank. Resolve those names so the entry can still appear.
    const candidateByName = buildIdIndex(
      normalizedCandidateTable.rows.map((row) => ({
        id: cell(row, idx.candidateName),
        value: { id: candidateKeyFor(row), name: cell(row, idx.candidateName) },
      })),
    );
    const companyByName = buildIdIndex(
      companyTable.rows.map((row) => ({
        id: cell(row, companyIdx.companyName),
        value: { id: companyKeyFor(row), name: cell(row, companyIdx.companyName) },
      })),
    );
    const pairKey = (candidateKey: string, companyKey: string) =>
      `${rowKey(candidateKey)}|${rowKey(companyKey)}`;
    const reschedulesByPair = new Map<string, number>();
    for (const row of rescheduleTable.rows) {
      const candidateName = cell(row, logIdx.candidateName);
      const companyName = cell(row, logIdx.companyName);
      if (candidateName && companyName) {
        const candidateRef = resolveId(candidateByName, candidateName);
        const companyRef = resolveId(companyByName, companyName);
        const pair = pairKey(
          candidateRef?.id ?? rowKey(candidateName),
          companyRef?.id ?? rowKey(companyName),
        );
        reschedulesByPair.set(pair, (reschedulesByPair.get(pair) ?? 0) + 1);
      } else {
        // Legacy logs that only carry an App ID can still be counted.
        const id = rowKey(cell(row, logIdx.appId));
        if (id) reschedulesByPair.set(`app:${id}`, (reschedulesByPair.get(`app:${id}`) ?? 0) + 1);
      }
    }
    const syncByPair = new Map<string, string>();
    for (const row of assignmentTable.rows) {
      const candidateId = cell(row, assignmentIdx.candidateId);
      const companyId = cell(row, assignmentIdx.companyId);
      const canonicalCandidateId =
        resolveId(candidateIndex, candidateId)?.id ??
        resolveId(candidateByName, cell(row, assignmentIdx.candidateName))?.id ??
        candidateId.trim();
      const canonicalCompanyId =
        resolveId(companyIndex, companyId)?.id ??
        resolveId(companyByName, cell(row, assignmentIdx.companyName))?.id ??
        companyId.trim();
      const pair = `${canonicalCandidateId}|${canonicalCompanyId}`;
      syncByPair.set(pair, cell(row, assignmentIdx.syncStatus) || "Not assigned");
    }

    const applicationsByCandidate = new Map<string, CandidateApplication[]>();
    const applicationsByCompany = new Map<string, CandidateApplication[]>();
    const applications: CandidateApplication[] = [];
    const applicationPairs = new Set<string>();
    const seenApplicationRows = new Set<string>();
    for (const row of applicationTable.rows) {
      if (!row.values.some(value => value.trim())) continue;
      const fingerprint = JSON.stringify(row.values.map(normalizeSheetText));
      if (seenApplicationRows.has(fingerprint)) continue;
      seenApplicationRows.add(fingerprint);
      const candidateId = cell(row, appIdx.candidateId);
      const companyId = cell(row, appIdx.companyId);
      const appId = cell(row, appIdx.appId);
      const candidateName = cell(row, appIdx.candidateName);
      const companyName = cell(row, appIdx.companyName);
      const candidateRef =
        resolveId(candidateIndex, candidateId) ?? resolveId(candidateByName, candidateName);
      const companyRef =
        resolveId(companyIndex, companyId) ?? resolveId(companyByName, companyName);
      const canonicalCandidateId = candidateRef?.id || rowKey(candidateRef?.name || candidateName);
      const canonicalCompanyId = companyRef?.id || rowKey(companyRef?.name || companyName);
      const pair = pairKey(canonicalCandidateId, canonicalCompanyId);
      const logCount =
        reschedulesByPair.get(pair) ??
        (appId ? reschedulesByPair.get(`app:${rowKey(appId)}`) : undefined);
      const application: CandidateApplication = {
        rowNumber: row.rowNumber,
        sheetName: names.applications,
        feedbackSupported: findHeaderIndex(applicationTable.headers, "Call Feedback") >= 0,
        appId,
        candidateId,
        candidateName: candidateRef?.name || candidateName,
        companyId,
        companyName: companyRef?.name || companyName,
        appliedDate: cell(row, appIdx.appliedDate),
        stage: cell(row, appIdx.stage),
        interviewDate: cell(row, appIdx.interviewDate),
        rescheduleCount: logCount ?? toCount(cell(row, appIdx.rescheduleCount)),
        callStatus: cell(row, appIdx.callStatus),
        callFeedback: cell(row, appIdx.callFeedback),
        emailSent: cell(row, appIdx.emailSent),
        lastFollowUp: cell(row, appIdx.lastFollowUp),
        nextAction: cell(row, appIdx.nextAction),
        syncStatus:
          syncByPair.get(pairKey(canonicalCandidateId, canonicalCompanyId)) ?? "Not assigned",
      };
      const candidateApps = applicationsByCandidate.get(canonicalCandidateId) ?? [];
      candidateApps.push(application);
      applicationsByCandidate.set(canonicalCandidateId, candidateApps);
      const companyApps = applicationsByCompany.get(canonicalCompanyId) ?? [];
      companyApps.push(application);
      applicationsByCompany.set(canonicalCompanyId, companyApps);
      applications.push(application);
      applicationPairs.add(pairKey(canonicalCandidateId, canonicalCompanyId));
    }

    // Rows in the reschedule log describe an application (candidate + company).
    // Treat them as applications too unless the same pair already exists in the
    // applications tab. IDs are optional now, so match on names.
    const logNameIdx = {
      originalDate: findHeaderIndex(rescheduleTable.headers, "Original Date"),
      newDate: findHeaderIndex(rescheduleTable.headers, "New Date"),
      followUp: findHeaderIndex(rescheduleTable.headers, "Follow-up Email Sent"),
      loggedAt: findHeaderIndex(rescheduleTable.headers, "Logged At"),
    };
    for (const row of rescheduleTable.rows) {
      const candidateName = cell(row, logIdx.candidateName);
      const companyName = cell(row, logIdx.companyName);
      if (!candidateName || !companyName) continue;
      const candidateRef = resolveId(candidateByName, candidateName);
      const companyRef = resolveId(companyByName, companyName);
      const canonicalCandidateId = candidateRef?.id ?? rowKey(candidateName);
      const canonicalCompanyId = companyRef?.id ?? rowKey(companyName);
      const pair = pairKey(canonicalCandidateId, canonicalCompanyId);
      if (applicationPairs.has(pair)) continue;
      const app: CandidateApplication = {
        rowNumber: row.rowNumber,
        sheetName: names.reschedules,
        feedbackSupported: findHeaderIndex(rescheduleTable.headers, "Call Feedback") >= 0,
        appId: `INFER-${row.rowNumber}`,
        candidateId: candidateRef?.id ?? "",
        candidateName: candidateRef?.name || candidateName.trim(),
        companyId: companyRef?.id ?? "",
        companyName: companyRef?.name || companyName.trim(),
        appliedDate:
          cell(row, logNameIdx.originalDate) || cell(row, logNameIdx.loggedAt).slice(0, 10),
        stage: "",
        interviewDate: "",
        rescheduleCount: 1,
        callStatus: "",
        callFeedback: "",
        emailSent: /yes/i.test(cell(row, logNameIdx.followUp)) ? "Yes" : "",
        lastFollowUp: cell(row, logNameIdx.newDate),
        nextAction: "",
        syncStatus: syncByPair.get(pair) ?? "Not assigned",
      };
      const candidateApps = applicationsByCandidate.get(canonicalCandidateId) ?? [];
      candidateApps.push(app);
      applicationsByCandidate.set(canonicalCandidateId, candidateApps);
      const companyApps = applicationsByCompany.get(canonicalCompanyId) ?? [];
      companyApps.push(app);
      applicationsByCompany.set(canonicalCompanyId, companyApps);
      applications.push(app);
      applicationPairs.add(pair);
    }

    const candidates: CandidateDetail[] = distinctExactRows(normalizedCandidateTable.rows, row => row.values)
      .map((row) => {
        const candidateId = cell(row, idx.candidateId);
        const candidateName = cell(row, idx.candidateName);
        const candidateRef = resolveId(candidateIndex, candidateId) ??
          resolveId(candidateByName, candidateName) ?? {
            id: candidateKeyFor(row),
            name: candidateName,
          };
        const applications = applicationsByCandidate.get(candidateRef.id) ?? [];
        return {
          candidateId,
          rowNumber: row.rowNumber,
          name: candidateName,
          phone: cell(row, idx.candidatePhone),
          email: cell(row, idx.candidateEmail),
          role: cell(row, idx.candidateRole),
          mockDate: cell(row, idx.mockDate),
          mockInterviewer: cell(row, idx.mockInterviewer),
          mockScore: cell(row, idx.mockScore),
          mockFeedback: cell(row, idx.mockFeedback),
          mockStatus: cell(row, idx.mockStatus),
          companiesApplied: new Set(
            applications
              .map(
                (app) =>
                  resolveId(companyIndex, app.companyId)?.id ||
                  resolveId(companyByName, app.companyName)?.id ||
                  rowKey(app.companyName),
              )
              .filter(Boolean),
          ).size,
          offers: applications.filter((app) => /selected|offer/i.test(app.stage)).length,
          reschedules: applications.reduce((sum, app) => sum + app.rescheduleCount, 0),
          sheetTotalApplied: cell(row, idx.sheetTotalApplied),
          applications,
        };
      })
      .filter((candidate) => Boolean(candidate.candidateId || candidate.name || candidate.phone || candidate.email));

    const companies: CompanySummary[] = distinctExactRows(companyTable.rows, row => row.values)
      .map((row) => {
        const companyId = cell(row, companyIdx.companyId);
        const companyName = cell(row, companyIdx.companyName);
        const companyRef = resolveId(companyIndex, companyId) ??
          resolveId(companyByName, companyName) ?? {
            id: companyKeyFor(row),
            name: companyName,
          };
        const applications = applicationsByCompany.get(companyRef.id) ?? [];
        return {
          companyId,
          rowNumber: row.rowNumber,
          sheetName: names.companies,
          name: companyName,
          role: cell(row, companyIdx.role),
          status: cell(row, companyIdx.status),
          openPositions: cell(row, companyIdx.openPositions),
          notified: cell(row, companyIdx.notified),
          appliedCount: applications.length,
          shortlisted: applications.filter((app) => /shortlist/i.test(app.stage)).length,
          interviewsScheduled: applications.filter((app) => Boolean(app.interviewDate)).length,
          selected: applications.filter((app) => /selected|offer/i.test(app.stage)).length,
        };
      })
      .filter((company) => Boolean(company.companyId || company.name));

    return {
      spreadsheetId: discovery.spreadsheetId,
      spreadsheetTitle: discovery.spreadsheetTitle,
      sheetNames: names,
      candidates,
      companies,
      stats: {
        totalCandidates: candidates.length,
        mockPassed: candidates.filter(
          (candidate) => normalizeHeader(candidate.mockStatus) === "passed",
        ).length,
        companiesApplied: candidates.reduce(
          (sum, candidate) => sum + candidate.companiesApplied,
          0,
        ),
        totalApplications: applications.length,
        offers: candidates.reduce((sum, candidate) => sum + candidate.offers, 0),
        pendingFollowUps: applications.filter((app) => normalizeHeader(app.emailSent) !== "yes")
          .length,
        totalReschedules: Array.from(reschedulesByPair.values()).reduce(
          (sum, count) => sum + count,
          0,
        ),
        pendingAppSyncs: assignmentTable.rows.filter(
          (row) => normalizeHeader(cell(row, assignmentIdx.syncStatus)) !== "synced",
        ).length,
      },
      generatedAt: new Date().toISOString(),
    };
  });
}

export const CUSTOMER_TABS = CANDIDATE_INTAKE_TABS;

export type CustomerRecord = {
  sheetName: string;
  rowNumber: number;
  name: string;
  email: string;
  phone: string;
  course: string;
  month: string;
};

export type CustomerOverview = {
  spreadsheetId: string;
  spreadsheetTitle: string | null;
  sheetNames: string[];
  headers: string[];
  students: CustomerRecord[];
  generatedAt: string;
};

export function customerRecordsFromTable(
  sheetName: string,
  table: { headers: string[]; rows: SheetRow[] },
): CustomerRecord[] {
  return parseStudentSource(sheetName,table);
}

type StudentSourceSetting={_id:string;sheetId:number;sheetName:string;updatedBy:string;updatedAt:Date};
const studentSourceSettings=()=>getCollection<StudentSourceSetting>("crm_student_source_settings");
async function configuredStudentTab(metadata:Awaited<ReturnType<typeof listSheetTabs>>){
 const setting=await (await studentSourceSettings()).findOne({_id:metadata.spreadsheetId});
 if(setting){
  const tab=metadata.tabs.find(t=>t.sheetId===setting.sheetId);
  if(!tab)throw new StudentSourceError("The saved student source tab was deleted or is no longer available. Choose the correct source in Student Data Source.");
  return tab.name;
 }
 return selectStudentSource(metadata.tabs);
}
async function readStudentOverview(metadata:Awaited<ReturnType<typeof listSheetTabs>>,sheetName:string):Promise<CustomerOverview>{
 const [table]=await readSheetTables([sheetName],null);
 if(!table)throw new StudentSourceError("The selected student source could not be read.");
 return {spreadsheetId:metadata.spreadsheetId,spreadsheetTitle:metadata.spreadsheetTitle,sheetNames:[sheetName],headers:table.headers,students:customerRecordsFromTable(sheetName,table),generatedAt:new Date().toISOString()};
}
export async function getCustomerRecords(): Promise<CustomerOverview> {
 return withFriendlyError(async()=>{
  const metadata=await listSheetTabs();
  return readStudentOverview(metadata,await configuredStudentTab(metadata));
 });
}

/** Explicit admin scan: read only the first 51 rows of each tab. No raw cell values are returned. */
export async function inspectStudentSourceTabs(){
 return withFriendlyError(async()=>{
  const metadata=await listSheetTabs();
  let selected:string|null=null;
  try{selected=await configuredStudentTab(metadata);}catch(error){if(!(error instanceof StudentSourceError))throw error;}
  const options:{name:string;sheetId:number;samplePopulatedRows:number;sampleStudentRows:number;recognizedFields:string[];eligible:boolean}[]=[];
  const tabs=metadata.tabs.filter((t):t is SheetTab&{sheetId:number}=>t.sheetId!==null);
  for(let i=0;i<tabs.length;i+=15){
   const batch=tabs.slice(i,i+15);
   const tables=await readSheetTables(batch.map(t=>t.name),50);
   for(const [j,tab] of batch.entries()){
    const table=tables[j]??{headers:[],rows:[]};
    const d=inspectStudentSource(table);
    let sampleStudentRows=0;
    try{sampleStudentRows=customerRecordsFromTable(tab.name,table).length;}catch(error){if(!(error instanceof StudentSourceError))throw error;}
    options.push({name:tab.name,sheetId:tab.sheetId,samplePopulatedRows:d.populatedRows,sampleStudentRows,recognizedFields:d.recognizedFields,eligible:sampleStudentRows>0});
   }
  }
  return {workbook:metadata.spreadsheetTitle,selected,options};
 });
}
/** Validate the complete source before saving a workbook-scoped tab ID. */
export async function configureStudentSource(sheetId:number,actorId:string){
 return withFriendlyError(async()=>{
  const metadata=await listSheetTabs();
  const tab=metadata.tabs.find(t=>t.sheetId===sheetId);
  if(!tab)throw new StudentSourceError("The selected tab was not found in the connected workbook.");
  const result=await readStudentOverview(metadata,tab.name);
  if(!result.students.some(r=>r.name&&(r.email||r.phone)))throw new StudentSourceError("The selected tab has no recognizable student records with contact details. Source not changed.");
  await (await studentSourceSettings()).updateOne({_id:metadata.spreadsheetId},{$set:{sheetId,sheetName:tab.name,updatedBy:actorId,updatedAt:new Date()}},{upsert:true});
  return {sheetName:tab.name,count:result.students.length,workbook:metadata.spreadsheetTitle};
 });
}

export type PipelineSyncResult = {
  candidatesSheet: string;
  companiesSheet: string;
  candidateRanges: string[];
  companyRanges: string[];
  candidatesSynced: number;
  companiesSynced: number;
  syncedAt: string;
};

export async function syncPipelineCounts(
  candidateSheetOverride?: string | null,
): Promise<PipelineSyncResult> {
  return withFriendlyError(async () => {
    const overview = await getPipelineOverview(500, candidateSheetOverride);
    if (!overview.candidates.length) throw new Error("No candidate rows found to sync");

    const { sheets, spreadsheetId } = await getSheetsClient();
    const candidateSheet = overview.sheetNames.candidates;
    const companySheet = overview.sheetNames.companies;
    const [candidateTable, companyTable] = await Promise.all([
      readSheetRows(500, candidateSheet),
      safeReadRows(companySheet, 500),
    ]);

    const updateColumn = async (
      sheetName: string,
      headers: string[],
      label: string,
      values: string[],
    ) => {
      const index = findHeaderIndex(headers, label);
      if (index < 0 || values.length === 0) return null;
      const letter = columnLetter(index);
      const range = a1SheetRange(sheetName, `${letter}2:${letter}${values.length + 1}`);
      await sheets.spreadsheets.values.update({
        spreadsheetId,
        range,
        valueInputOption: "RAW",
        requestBody: { values: values.map((value) => [value]) },
      });
      return range;
    };

    const candidateById = buildIdIndex(
      overview.candidates.map((candidate) => ({
        id: candidate.candidateId.trim() || candidate.name,
        value: candidate,
      })),
    );
    const candidateIdIndex = findHeaderIndex(candidateTable.headers, "Candidate ID");
    const candidateNameIndex = findHeaderIndex(candidateTable.headers, "Name");
    const candidateForRow = (row: SheetRow) =>
      resolveId(candidateById, cell(row, candidateIdIndex)) ??
      resolveId(candidateById, cell(row, candidateNameIndex));
    const candidateRanges: string[] = [];
    for (const [label, values] of [
      [
        "Total Applied",
        candidateTable.rows.map((row) => String(candidateForRow(row)?.companiesApplied ?? 0)),
      ],
      ["Offers", candidateTable.rows.map((row) => String(candidateForRow(row)?.offers ?? 0))],
    ] as Array<[string, string[]]>) {
      const range = await updateColumn(candidateSheet, candidateTable.headers, label, values);
      if (range) candidateRanges.push(range);
    }
    if (candidateRanges.length === 0) {
      throw new Error(
        `The "${candidateSheet}" tab needs "Total Applied" and "Offers" header columns to sync counts`,
      );
    }

    const companyRanges: string[] = [];
    if (companyTable.headers.length && companyTable.rows.length) {
      const companyById = buildIdIndex(
        overview.companies.map((company) => ({
          id: company.companyId.trim() || company.name,
          value: company,
        })),
      );
      const companyIdIndex = findHeaderIndex(companyTable.headers, "Company ID");
      const companyNameIndex = findHeaderIndex(companyTable.headers, "Company Name");
      const companyForRow = (row: SheetRow) =>
        resolveId(companyById, cell(row, companyIdIndex)) ??
        resolveId(companyById, cell(row, companyNameIndex));
      const targets: Array<[string, (row: SheetRow) => string]> = [
        ["Total Applied", (row) => String(companyForRow(row)?.appliedCount ?? 0)],
        ["Shortlisted", (row) => String(companyForRow(row)?.shortlisted ?? 0)],
        ["Interviews Scheduled", (row) => String(companyForRow(row)?.interviewsScheduled ?? 0)],
        ["Selected", (row) => String(companyForRow(row)?.selected ?? 0)],
      ];
      for (const [label, getValue] of targets) {
        const range = await updateColumn(
          companySheet,
          companyTable.headers,
          label,
          companyTable.rows.map(getValue),
        );
        if (range) companyRanges.push(range);
      }
    }

    return {
      candidatesSheet: candidateSheet,
      companiesSheet: companySheet,
      candidateRanges,
      companyRanges,
      candidatesSynced: candidateTable.rows.length,
      companiesSynced: companyTable.rows.length,
      syncedAt: new Date().toISOString(),
    };
  });
}

export async function createPipelineSheet(name: string, template: SheetTemplate) {
  return withFriendlyError(async () => {
    const { sheets, spreadsheetId } = await getSheetsClient();
    const existing = await listSheetTabs();
    if (existing.tabs.some((tab) => rowKey(tab.name) === rowKey(name))) {
      throw new Error(`A tab named "${name}" already exists`);
    }

    const response = await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: {
        requests: [{ addSheet: { properties: { title: name } } }],
      },
    });
    invalidatePipelineDiscoveryCache();
    const sheetId = response.data.replies?.[0]?.addSheet?.properties?.sheetId ?? null;
    const headers = [...SHEET_TEMPLATE_HEADERS[template]];

    if (headers.length) {
      await sheets.spreadsheets.values.update({
        spreadsheetId,
        range: a1SheetRange(name, `A1:${columnLetter(headers.length - 1)}1`),
        valueInputOption: "RAW",
        requestBody: { values: [headers] },
      });
      if (sheetId !== null) {
        await sheets.spreadsheets.batchUpdate({
          spreadsheetId,
          requestBody: {
            requests: [
              {
                repeatCell: {
                  range: {
                    sheetId,
                    startRowIndex: 0,
                    endRowIndex: 1,
                    startColumnIndex: 0,
                    endColumnIndex: headers.length,
                  },
                  cell: {
                    userEnteredFormat: {
                      textFormat: { bold: true },
                      backgroundColor: { red: 0.92, green: 0.95, blue: 1 },
                    },
                  },
                  fields: "userEnteredFormat(textFormat,backgroundColor)",
                },
              },
              {
                updateSheetProperties: {
                  properties: { sheetId, gridProperties: { frozenRowCount: 1 } },
                  fields: "gridProperties.frozenRowCount",
                },
              },
            ],
          },
        });
      }
    }

    return { name, sheetId, template, headers };
  });
}

/* -------------------------------------------------------------------------- */
/* Candidate sharing -> Google Sheets                                          */
/* -------------------------------------------------------------------------- */

export const CANDIDATE_SHARES_TAB = "Candidate Shares";
export const CANDIDATE_SHARED_WITH_HEADER = "Shared With";
export const CANDIDATE_SHARE_LOG_HEADERS = [
  "Share ID",
  "Timestamp",
  "Action",
  "Candidate Name",
  "Recipient Type",
  "Recipient",
  "Can Edit",
  "Granted By",
] as const;

export type CandidateShareLogEntry = {
  shareId: string;
  action: "shared" | "updated" | "revoked";
  candidateId: string;
  candidateName: string;
  recipientType: "department" | "user";
  recipient: string;
  canEdit: boolean;
  grantedBy: string;
};

async function candidatePipelineSheetName(): Promise<string> {
  return (await discoverPipelineSheets()).names.candidates;
}

export async function getCandidateRowById(candidateId: string) {
  return withFriendlyError(async () => {
    const sheetName = await candidatePipelineSheetName();
    const table = await readSheetRows(null, sheetName);
    const idIndex = findHeaderIndex(table.headers, "Candidate ID");
    const nameIndex = findHeaderIndex(table.headers, "Name");
    const wanted = rowKey(candidateId);
    const row =
      (idIndex >= 0
        ? table.rows.find((item) => rowKey(cell(item, idIndex)) === wanted)
        : undefined) ?? table.rows.find((item) => rowKey(cell(item, nameIndex)) === wanted);
    if (!row) throw new Error(`Candidate "${candidateId}" was not found in the "${sheetName}" tab`);
    return { sheetName, rowNumber: row.rowNumber, headers: table.headers, values: row.values };
  });
}

export async function getCandidateRowIdentity(rowNumber: number, sheetOverride?: string | null) {
  return withFriendlyError(async () => {
    const sheetName = sheetOverride?.trim() || (await candidatePipelineSheetName());
    const { sheets, spreadsheetId } = await getSheetsClient(sheetName);
    const response = await sheets.spreadsheets.values.batchGet({
      spreadsheetId,
      ranges: [
        a1SheetRange(sheetName, "A1:Z1"),
        a1SheetRange(sheetName, `A${rowNumber}:Z${rowNumber}`),
      ],
    });
    const headers = ((response.data.valueRanges?.[0]?.values?.[0] ?? []) as unknown[]).map(String);
    const values = ((response.data.valueRanges?.[1]?.values?.[0] ?? []) as unknown[]).map(String);
    const idIndex = findHeaderIndex(headers, "Candidate ID");
    const nameIndex = findHeaderIndex(headers, "Name");
    return {
      sheetName,
      candidateId: idIndex >= 0 ? (values[idIndex] ?? "").trim() : "",
      candidateName: nameIndex >= 0 ? (values[nameIndex] ?? "").trim() : "",
      headers,
      values,
    };
  });
}

export async function updateCandidateSharedWith(
  candidateId: string,
  labels: string[],
  sheetOverride?: string | null,
  rowNumber?: number | null,
  candidateName?: string | null,
) {
  return withFriendlyError(async () => {
    const sheetName = sheetOverride?.trim() || (await candidatePipelineSheetName());
    const { sheets, spreadsheetId } = await getSheetsClient(sheetName);
    const tableResponse = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: a1SheetRange(sheetName, "A:ZZ"),
    });
    const allRows = (tableResponse.data.values ?? []).map((row) => row.map(String));
    const headers = allRows[0] ?? [];
    if (isCandidateIntakeTab(sheetName, headers) && !isCandidatePipelineHeaders(headers)) {
      // Intake tabs have no stable header row; sharing remains in MongoDB and the log.
      return { sheetName, range: null, updatedRange: null };
    }
    const idIndex = findHeaderIndex(headers, "Candidate ID");
    const nameIndex = findHeaderIndex(headers, "Name");
    const wanted = rowKey(candidateId);
    const wantedName = rowKey(candidateName ?? "");
    let rowIndex = -1;
    if (rowNumber && rowNumber >= 2 && rowNumber <= allRows.length) {
      rowIndex = rowNumber - 1;
    } else if (wanted && idIndex >= 0) {
      rowIndex = allRows.findIndex(
        (row, index) => index > 0 && rowKey(row[idIndex] ?? "") === wanted,
      );
    }
    if (rowIndex < 0 && wantedName && nameIndex >= 0) {
      rowIndex = allRows.findIndex(
        (row, index) => index > 0 && rowKey(row[nameIndex] ?? "") === wantedName,
      );
    }
    if (rowIndex < 0) {
      throw new Error(
        `Candidate "${candidateName || candidateId}" was not found in the "${sheetName}" tab`,
      );
    }

    let columnIndex = findHeaderIndex(headers, CANDIDATE_SHARED_WITH_HEADER);
    if (columnIndex < 0) {
      // Keep the new column inside the A:Z range used by the rest of the app.
      columnIndex = Math.max(headers.length, 12);
      await sheets.spreadsheets.values.update({
        spreadsheetId,
        range: a1SheetRange(sheetName, `${columnLetter(columnIndex)}1`),
        valueInputOption: "RAW",
        requestBody: { values: [[CANDIDATE_SHARED_WITH_HEADER]] },
      });
    }

    const range = a1SheetRange(sheetName, `${columnLetter(columnIndex)}${rowIndex + 1}`);
    const response = await sheets.spreadsheets.values.update({
      spreadsheetId,
      range,
      valueInputOption: "RAW",
      requestBody: { values: [[labels.join(", ")]] },
    });
    return { sheetName, range, updatedRange: response.data.updatedRange ?? null };
  });
}

let candidateShareLogReady = false;

async function ensureCandidateShareLogTab() {
  const { sheets, spreadsheetId } = await getSheetsClient();
  if (candidateShareLogReady) {
    return { sheets, spreadsheetId, sheetName: CANDIDATE_SHARES_TAB };
  }

  const tabs = await listSheetTabs();
  let sheetName = tabs.tabs.find((tab) => rowKey(tab.name) === rowKey(CANDIDATE_SHARES_TAB))?.name;
  if (!sheetName) {
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: { requests: [{ addSheet: { properties: { title: CANDIDATE_SHARES_TAB } } }] },
    });
    sheetName = CANDIDATE_SHARES_TAB;
  }

  const headerResponse = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: a1SheetRange(sheetName, "A1:Z1"),
  });
  if (!(headerResponse.data.values?.[0] ?? []).length) {
    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: a1SheetRange(sheetName, `A1:${columnLetter(CANDIDATE_SHARE_LOG_HEADERS.length - 1)}1`),
      valueInputOption: "RAW",
      requestBody: { values: [[...CANDIDATE_SHARE_LOG_HEADERS]] },
    });
  }

  candidateShareLogReady = true;
  return { sheets, spreadsheetId, sheetName };
}

export async function appendCandidateShareLog(entry: CandidateShareLogEntry) {
  return withFriendlyError(async () => {
    const row = [
      entry.shareId,
      new Date().toISOString(),
      entry.action,
      entry.candidateName,
      entry.recipientType,
      entry.recipient,
      entry.canEdit ? "yes" : "no",
      entry.grantedBy,
    ];

    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const { sheets, spreadsheetId, sheetName } = await ensureCandidateShareLogTab();
        const response = await sheets.spreadsheets.values.append({
          spreadsheetId,
          range: a1SheetRange(sheetName, "A:H"),
          valueInputOption: "RAW",
          requestBody: { values: [row] },
        });
        return { sheetName, updatedRange: response.data.updates?.updatedRange ?? null };
      } catch (error) {
        candidateShareLogReady = false;
        if (attempt === 1) throw error;
      }
    }
    throw new Error("Could not write the candidate sharing log");
  });
}

/* -------------------------------------------------------------------------- */
/* HR interview scheduling -> Google Sheets                                    */
/* -------------------------------------------------------------------------- */

export const HR_INTERVIEWS_TAB = "HR Interviews";

let hrInterviewsTabReady = false;

/** Create the HR scheduling tab on first use, then keep its header row in place. */
export async function ensureHrInterviewsTab(): Promise<string> {
  return withFriendlyError(async () => {
    const { sheets, spreadsheetId } = await getSheetsClient();
    if (hrInterviewsTabReady) return HR_INTERVIEWS_TAB;

    const tabs = await listSheetTabs();
    let sheetName = tabs.tabs.find((tab) => rowKey(tab.name) === rowKey(HR_INTERVIEWS_TAB))?.name;
    if (!sheetName) {
      await sheets.spreadsheets.batchUpdate({
        spreadsheetId,
        requestBody: { requests: [{ addSheet: { properties: { title: HR_INTERVIEWS_TAB } } }] },
      });
      sheetName = HR_INTERVIEWS_TAB;
    }

    const headerResponse = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: a1SheetRange(sheetName, "A1:Z1"),
    });
    if (!(headerResponse.data.values?.[0] ?? []).length) {
      await sheets.spreadsheets.values.update({
        spreadsheetId,
        range: a1SheetRange(sheetName, `A1:${columnLetter(HR_INTERVIEW_HEADERS.length - 1)}1`),
        valueInputOption: "USER_ENTERED",
        requestBody: { values: [[...HR_INTERVIEW_HEADERS]] },
      });
    }

    hrInterviewsTabReady = true;
    return sheetName;
  });
}

/* -------------------------------------------------------------------------- */
/* Company sharing -> Google Sheets                                            */
/* -------------------------------------------------------------------------- */

export const COMPANY_SHARES_TAB = "Company Shares";
export const COMPANY_SHARED_WITH_HEADER = "Shared With";
export const COMPANY_SHARE_LOG_HEADERS = [
  "Share ID",
  "Timestamp",
  "Action",
  "Company ID",
  "Company Name",
  "Recipient Type",
  "Recipient",
  "Can Edit",
  "Granted By",
] as const;

export type CompanyShareLogEntry = {
  shareId: string;
  action: "shared" | "updated" | "revoked";
  companyId: string;
  companyName: string;
  recipientType: "department" | "user";
  recipient: string;
  canEdit: boolean;
  grantedBy: string;
};

// The companies tab sometimes leaves the ID column blank, so fall back to the
// row number the same way the candidate pipeline does.
export function companyRowKey(companyId: string, companyName: string, rowNumber?: number): string {
  const id = companyId?.trim();
  if (id) return rowKey(id);
  const name = companyName?.trim();
  if (name) return rowKey(name);
  return `ROW-${rowNumber ?? 0}`;
}

async function companyPipelineSheetName(): Promise<string> {
  return (await discoverPipelineSheets()).names.companies;
}

export async function getCompanyRowIdentity(rowNumber: number, sheetOverride?: string | null) {
  return withFriendlyError(async () => {
    const sheetName = sheetOverride?.trim() || (await companyPipelineSheetName());
    const { sheets, spreadsheetId } = await getSheetsClient(sheetName);
    const response = await sheets.spreadsheets.values.batchGet({
      spreadsheetId,
      ranges: [
        a1SheetRange(sheetName, "A1:Z1"),
        a1SheetRange(sheetName, `A${rowNumber}:Z${rowNumber}`),
      ],
    });
    const headers = ((response.data.valueRanges?.[0]?.values?.[0] ?? []) as unknown[]).map(String);
    const values = ((response.data.valueRanges?.[1]?.values?.[0] ?? []) as unknown[]).map(String);
    const idIndex = findHeaderIndex(headers, "Company ID");
    const nameIndex = findHeaderIndex(headers, "Company Name");
    return {
      sheetName,
      companyId: idIndex >= 0 ? (values[idIndex] ?? "").trim() : "",
      companyName: nameIndex >= 0 ? (values[nameIndex] ?? "").trim() : "",
      headers,
      values,
    };
  });
}

export async function updateCompanySharedWith(
  companyId: string,
  labels: string[],
  sheetOverride?: string | null,
  rowNumber?: number | null,
  companyName?: string | null,
) {
  return withFriendlyError(async () => {
    const sheetName = sheetOverride?.trim() || (await companyPipelineSheetName());
    const { sheets, spreadsheetId } = await getSheetsClient(sheetName);
    const tableResponse = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: a1SheetRange(sheetName, "A:ZZ"),
    });
    const allRows = (tableResponse.data.values ?? []).map((row) => row.map(String));
    const headers = allRows[0] ?? [];
    const idIndex = findHeaderIndex(headers, "Company ID");
    const nameIndex = findHeaderIndex(headers, "Company Name");
    const wanted = rowKey(companyId);
    const wantedName = rowKey(companyName ?? "");
    let rowIndex = -1;
    if (rowNumber && rowNumber >= 2 && rowNumber <= allRows.length) {
      rowIndex = rowNumber - 1;
    } else if (wanted && idIndex >= 0) {
      rowIndex = allRows.findIndex(
        (row, index) => index > 0 && rowKey(row[idIndex] ?? "") === wanted,
      );
    }
    if (rowIndex < 0 && wantedName && nameIndex >= 0) {
      rowIndex = allRows.findIndex(
        (row, index) => index > 0 && rowKey(row[nameIndex] ?? "") === wantedName,
      );
    }
    if (rowIndex < 0) {
      throw new Error(
        `Company "${companyName || companyId}" was not found in the "${sheetName}" tab`,
      );
    }

    let columnIndex = findHeaderIndex(headers, COMPANY_SHARED_WITH_HEADER);
    if (columnIndex < 0) {
      columnIndex = Math.max(headers.length, 9);
      await sheets.spreadsheets.values.update({
        spreadsheetId,
        range: a1SheetRange(sheetName, `${columnLetter(columnIndex)}1`),
        valueInputOption: "RAW",
        requestBody: { values: [[COMPANY_SHARED_WITH_HEADER]] },
      });
    }

    const range = a1SheetRange(sheetName, `${columnLetter(columnIndex)}${rowIndex + 1}`);
    const response = await sheets.spreadsheets.values.update({
      spreadsheetId,
      range,
      valueInputOption: "RAW",
      requestBody: { values: [[labels.join(", ")]] },
    });
    invalidatePipelineDiscoveryCache();
    return { sheetName, range, updatedRange: response.data.updatedRange ?? null };
  });
}

export type CompanyDetailsUpdate = {
  rowNumber: number;
  role?: string | undefined;
  status?: string | undefined;
  openPositions?: string | undefined;
  notified?: string | undefined;
};

export async function updateCompanyDetails(
  data: CompanyDetailsUpdate,
  sheetOverride?: string | null,
) {
  return withFriendlyError(async () => {
    const sheetName = sheetOverride?.trim() || (await companyPipelineSheetName());
    const current = await getCompanyRowIdentity(data.rowNumber, sheetName);
    const values = Array.from({ length: 26 }, (_, index) => current.values[index] ?? "");
    const setCellValue = (label: string, value: string | undefined) => {
      if (value !== undefined) {
        const index = findHeaderIndex(current.headers, label);
        if (index >= 0 && index < values.length) values[index] = value;
      }
    };
    setCellValue("Role", data.role);
    setCellValue("Company Status", data.status);
    setCellValue("Open Positions", data.openPositions);
    setCellValue("New Company Notified", data.notified);
    const result = await updateSheetRow(data.rowNumber, values, sheetName);
    return { ...result, rowNumber: data.rowNumber, sheetName };
  });
}

let companyShareLogReady = false;

async function ensureCompanyShareLogTab() {
  const { sheets, spreadsheetId } = await getSheetsClient();
  if (companyShareLogReady) {
    return { sheets, spreadsheetId, sheetName: COMPANY_SHARES_TAB };
  }

  const tabs = await listSheetTabs();
  let sheetName = tabs.tabs.find((tab) => rowKey(tab.name) === rowKey(COMPANY_SHARES_TAB))?.name;
  if (!sheetName) {
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: { requests: [{ addSheet: { properties: { title: COMPANY_SHARES_TAB } } }] },
    });
    sheetName = COMPANY_SHARES_TAB;
  }

  const headerResponse = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: a1SheetRange(sheetName, "A1:Z1"),
  });
  if (!(headerResponse.data.values?.[0] ?? []).length) {
    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: a1SheetRange(sheetName, `A1:${columnLetter(COMPANY_SHARE_LOG_HEADERS.length - 1)}1`),
      valueInputOption: "RAW",
      requestBody: { values: [[...COMPANY_SHARE_LOG_HEADERS]] },
    });
  }

  companyShareLogReady = true;
  return { sheets, spreadsheetId, sheetName };
}

export async function appendCompanyShareLog(entry: CompanyShareLogEntry) {
  return withFriendlyError(async () => {
    const row = [
      entry.shareId,
      new Date().toISOString(),
      entry.action,
      entry.companyId,
      entry.companyName,
      entry.recipientType,
      entry.recipient,
      entry.canEdit ? "yes" : "no",
      entry.grantedBy,
    ];

    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const { sheets, spreadsheetId, sheetName } = await ensureCompanyShareLogTab();
        const response = await sheets.spreadsheets.values.append({
          spreadsheetId,
          range: a1SheetRange(sheetName, "A:I"),
          valueInputOption: "RAW",
          requestBody: { values: [row] },
        });
        return { sheetName, updatedRange: response.data.updates?.updatedRange ?? null };
      } catch (error) {
        companyShareLogReady = false;
        if (attempt === 1) throw error;
      }
    }
    throw new Error("Could not write the company sharing log");
  });
}

export type SheetsContext = { user?: SessionUser; userId?: string };

export async function readMockInterviewWorkbook(selectedSheet?: string) {
  return withFriendlyError(async () => {
    const { sheets, spreadsheetId } = await getSheetsClient();
    const metadata = await sheets.spreadsheets.get({ spreadsheetId, fields: "sheets(properties(title,sheetType,gridProperties(columnCount)),basicFilter,filterViews(filterViewId,title,range,criteria,filterSpecs))" });
    const available = (metadata.data.sheets ?? []).filter(tab => tab.properties?.sheetType === "GRID" && tab.properties.title);
    const tabs = selectedSheet ? available.filter(tab => tab.properties?.title === selectedSheet) : available;
    if (selectedSheet && !tabs.length) throw new Error("Selected worksheet no longer exists. Refresh the sheet list.");
    const results = [];
    for (let start=0; start<tabs.length; start+=5) {
      const batch=tabs.slice(start,start+5);
      const response=await sheets.spreadsheets.values.batchGet({spreadsheetId, ranges:batch.map(tab=>a1SheetRange(tab.properties!.title!, "A1:"+columnLetter(Math.max(0,(tab.properties?.gridProperties?.columnCount ?? 26)-1)))), majorDimension:"ROWS", valueRenderOption:"FORMATTED_VALUE"});
      if(response.data.valueRanges?.length!==batch.length) throw new Error("Incomplete spreadsheet response");
      for(const [index,tab] of batch.entries()) {
        results.push({sheetName:tab.properties!.title!, rows:(response.data.valueRanges?.[index]?.values ?? []).map(row=>row.map(value=>String(value??""))), basicFilter:Boolean(tab.basicFilter), filterViews:(tab.filterViews??[]).map(view=>({title:view.title??"Unnamed filter",id:view.filterViewId??null}))});
      }
    }
    return results;
  });
}

export async function editMockInterviewCell(input:{sheetName:string;rowNumber:number;headerRow:number;sourceVersion:string;field:MockField;value:string}) {
  const [tab]=await readMockInterviewWorkbook(input.sheetName);
  if(!tab) throw new Error("Worksheet unavailable");
  const record=parseMockSheet(tab.sheetName,tab.rows).records.find(r=>r.rowNumber===input.rowNumber);
  if(!record||record.headerRow!==input.headerRow||record.sourceVersion!==input.sourceVersion) throw new Error("Source row changed. Refresh before editing.");
  if(!record.editableFields.includes(input.field)) throw new Error("This field has no editable source column");
  const headers=tab.rows[input.headerRow-1]??[];
  const column=resolveMockColumn(headers,input.field);
  if(column<0) throw new Error("Source column is missing or ambiguous");
  const {sheets,spreadsheetId}=await getSheetsClient(input.sheetName);
  const end=columnLetter(Math.max(headers.length,tab.rows[input.rowNumber-1]?.length??0)-1);
  const check=await sheets.spreadsheets.values.batchGet({spreadsheetId,ranges:[a1SheetRange(input.sheetName,"A"+input.headerRow+":"+end+input.headerRow),a1SheetRange(input.sheetName,"A"+input.rowNumber+":"+end+input.rowNumber)],valueRenderOption:"FORMATTED_VALUE"});
  const currentHeader=(check.data.valueRanges?.[0]?.values?.[0]??[]).map(String);
  const currentRow=(check.data.valueRanges?.[1]?.values?.[0]??[]).map(String);
  if(mockRowSnapshot(currentHeader)!==mockRowSnapshot(headers)||mockRowSnapshot(currentRow)!==input.sourceVersion) throw new Error("Source changed during editing. Refresh and retry.");
  const range=a1SheetRange(input.sheetName,columnLetter(column)+input.rowNumber);
  const formula=await sheets.spreadsheets.values.get({spreadsheetId,range,valueRenderOption:"FORMULA"});
  if(String(formula.data.values?.[0]?.[0]??"").startsWith("=")) throw new Error("Formula cells cannot be overwritten here");
  const value=isMissingMockValue(input.value)?"":input.value.trim();
  await sheets.spreadsheets.values.update({spreadsheetId,range,valueInputOption:"RAW",requestBody:{values:[[value]]}});
  invalidatePipelineDiscoveryCache();
  return {range,field:input.field};
}
