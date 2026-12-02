import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAuth, requireSessionProfile, type SessionUser } from "./auth";
import { logActivity } from "./activity";
import {
  assertCanUpdateApplicationRow,
  assertCanUpdateSheetRow,
  getVisibleCandidatePipeline,
} from "./candidate-sharing";
import {
  appendSheetRow,
  createPipelineSheet,
  inspectStudentSourceTabs,
  configureStudentSource,
  getSheetsStatus,
  listCandidateSourceTabs,
  listSheetTabs,
  readAllSheetTabs,
  readSheetRows,
  syncPipelineCounts,
  testSheetsConnection,
  updateApplicationFeedback,
  updateSheetRow,
} from "./google-sheets";
import {
  AppError,
  assertEditableSheetName,
  optionalSheetNameSchema,
  requireSameOrigin,
  sheetNameGuard,
  withSecurity,
} from "./security";
import { readMongoStudentDirectory } from "./students-mongo";
import { StudentSourceError } from "@/lib/student-source";
import { assertAdmin, assertNavPermission } from "./guards";

type SheetsContext = { user?: SessionUser; userId?: string };

/** Tabs created by the sharing flows; only admins may append to them. */
const SHARING_LOG_TABS = ["Candidate Shares", "Company Shares"];

function assertWritableSheet(name: string | undefined, profile: SessionUser) {
  const value = name?.trim();
  if (!value) return;
  if (SHARING_LOG_TABS.some((tab) => tab.toLowerCase() === value.toLowerCase())) {
    assertAdmin(profile);
  }
}

// Google Sheets is a shared workspace: any active, signed-in user with the
// "sheets" page permission may read it. Writes are gated per row by the
// candidate/company sharing model (see candidate-sharing.ts).
async function requireSheetsUser(context: SheetsContext) {
  return requireSessionProfile(context);
}

// Only tabs that actually exist in the spreadsheet may be referenced, so a
// crafted sheet name can never reach the Google API.
const resolveSheetName = sheetNameGuard(async () => {
  const { tabs } = await listSheetTabs();
  return tabs.map((tab) => tab.name);
});

const rowValuesSchema = z.array(z.string().max(1000)).min(1).max(26);
const sheetNameSchema = optionalSheetNameSchema;

export const listGoogleSheetsTabs = createServerFn({ method: "GET" })
  .middleware([requireAuth])
  .handler(
    withSecurity(async ({ context }: { context: SheetsContext }) => {
      const profile = await requireSheetsUser(context);
      assertNavPermission(profile, "sheets");
      return listSheetTabs();
    }),
  );

/** Only real candidate pipelines/intake tabs; unrelated tabs must not be offered as sources. */
export const listCandidateSourceSheets = createServerFn({ method: "GET" })
  .middleware([requireAuth])
  .handler(
    withSecurity(async ({ context }: { context: SheetsContext }) => {
      const profile = await requireSheetsUser(context);
      assertNavPermission(profile, "sheets");
      return listCandidateSourceTabs();
    }),
  );

export const getGoogleSheetsStatus = createServerFn({ method: "GET" })
  .middleware([requireAuth])
  .handler(
    withSecurity(async ({ context }: { context: SheetsContext }) => {
      const profile = await requireSheetsUser(context);
      assertNavPermission(profile, "sheets");
      return getSheetsStatus();
    }),
  );

export const testGoogleSheetsConnection = createServerFn({ method: "POST" })
  .middleware([requireAuth, requireSameOrigin])
  .validator(z.object({ sheetName: sheetNameSchema }))
  .handler(
    withSecurity(
      async ({
        context,
        data,
      }: {
        context: SheetsContext;
        data: { sheetName?: string | undefined };
      }) => {
        const profile = await requireSheetsUser(context);
        assertNavPermission(profile, "sheets");
        const sheetName = await resolveSheetName(data.sheetName);
        const result = await testSheetsConnection(sheetName);
        await logActivity({
          actorId: profile.id,
          action: "sheets_connection_tested",
          entityType: "google_sheet",
          entityId: result.spreadsheetId,
          details: { sheetName: result.sheetName },
        });
        return result;
      },
    ),
  );

export const readGoogleSheet = createServerFn({ method: "GET" })
  .middleware([requireAuth])
  .validator(
    z.object({
      limit: z.number().int().min(1).max(500).optional(),
      sheetName: sheetNameSchema,
    }),
  )
  .handler(
    withSecurity(
      async ({
        context,
        data,
      }: {
        context: SheetsContext;
        data: { limit?: number | undefined; sheetName?: string | undefined };
      }) => {
        const profile = await requireSheetsUser(context);
        assertAdmin(profile);
        assertNavPermission(profile, "sheets");
        const sheetName = await resolveSheetName(data.sheetName);
        return readSheetRows(data.limit ?? 200, sheetName);
      },
    ),
  );

export const readAllGoogleSheets = createServerFn({ method: "GET" })
  .middleware([requireAuth])
  .validator(z.object({ limit: z.number().int().min(1).max(500).optional() }))
  .handler(
    withSecurity(
      async ({
        context,
        data,
      }: {
        context: SheetsContext;
        data: { limit?: number | undefined };
      }) => {
        const profile = await requireSheetsUser(context);
        assertAdmin(profile);
        assertNavPermission(profile, "sheets");
        return readAllSheetTabs(data.limit ?? 200);
      },
    ),
  );

export const appendGoogleSheetRow = createServerFn({ method: "POST" })
  .middleware([requireAuth, requireSameOrigin])
  .validator(z.object({ values: rowValuesSchema, sheetName: sheetNameSchema }))
  .handler(
    withSecurity(
      async ({
        context,
        data,
      }: {
        context: SheetsContext;
        data: { values: string[]; sheetName?: string | undefined };
      }) => {
        const profile = await requireSheetsUser(context);
        assertAdmin(profile);
        assertNavPermission(profile, "sheets");
        const sheetName = await resolveSheetName(data.sheetName);
        assertWritableSheet(sheetName, profile);
        assertEditableSheetName(sheetName ?? "");
        const result = await appendSheetRow(data.values, sheetName);
        await logActivity({
          actorId: profile.id,
          action: "sheet_row_appended",
          entityType: "google_sheet",
          entityId: result.updatedRange,
          details: { columnCount: data.values.length },
        });
        return result;
      },
    ),
  );

export const updateGoogleSheetRow = createServerFn({ method: "POST" })
  .middleware([requireAuth, requireSameOrigin])
  .validator(
    z.object({
      rowNumber: z.number().int().min(2).max(100000),
      values: rowValuesSchema,
      sheetName: sheetNameSchema,
    }),
  )
  .handler(
    withSecurity(
      async ({
        context,
        data,
      }: {
        context: SheetsContext;
        data: { rowNumber: number; values: string[]; sheetName?: string | undefined };
      }) => {
        const profile = await requireSheetsUser(context);
        const sheetName = await resolveSheetName(data.sheetName);
        // Row-level sharing permission is enforced for every caller; admins
        // bypass by role only.
        await assertCanUpdateSheetRow(profile, {
          rowNumber: data.rowNumber,
          sheetName: sheetName ?? null,
        });
        const result = await updateSheetRow(data.rowNumber, data.values, sheetName);
        await logActivity({
          actorId: profile.id,
          action: "sheet_row_updated",
          entityType: "google_sheet",
          entityId: result.updatedRange,
          details: { rowNumber: data.rowNumber, columnCount: data.values.length },
        });
        return result;
      },
    ),
  );

export const updateApplicationFeedbackSheet = createServerFn({ method: "POST" })
  .middleware([requireAuth, requireSameOrigin])
  .validator(
    z.object({
      rowNumber: z.number().int().min(2).max(100000),
      sheetName: sheetNameSchema,
      callFeedback: z.string().max(3000),
      callStatus: z.string().max(200).optional(),
      nextAction: z.string().max(1000).optional(),
    }),
  )
  .handler(
    withSecurity(
      async ({
        context,
        data,
      }: {
        context: SheetsContext;
        data: {
          rowNumber: number;
          sheetName?: string | undefined;
          callFeedback: string;
          callStatus?: string | undefined;
          nextAction?: string | undefined;
        };
      }) => {
        const profile = await requireSheetsUser(context);
        const sheetName = await resolveSheetName(data.sheetName);
        await assertCanUpdateApplicationRow(profile, {
          rowNumber: data.rowNumber,
          sheetName: sheetName ?? null,
        });
        const result = await updateApplicationFeedback(
          {
            rowNumber: data.rowNumber,
            callFeedback: data.callFeedback,
            callStatus: data.callStatus,
            nextAction: data.nextAction,
          },
          sheetName,
        );
        await logActivity({
          actorId: profile.id,
          action: "application_feedback_updated",
          entityType: "google_sheet",
          entityId: result.updatedRange,
          details: { rowNumber: data.rowNumber, sheetName: result.sheetName },
        });
        return result;
      },
    ),
  );

export const getCandidatesPipeline = createServerFn({ method: "GET" })
  .middleware([requireAuth])
  .validator(z.object({ sheetName: sheetNameSchema }).optional())
  .handler(
    withSecurity(
      async ({
        context,
        data,
      }: {
        context: SheetsContext;
        data?: { sheetName?: string | undefined } | undefined;
      }) => {
        const profile = await requireSheetsUser(context);
        const sheetName = await resolveSheetName(data?.sheetName);
        return getVisibleCandidatePipeline(profile, sheetName);
      },
    ),
  );

export const getCustomers = createServerFn({ method: "GET" })
  .middleware([requireAuth])
  .handler(
    withSecurity(async ({ context }: { context: SheetsContext }) => {
      const profile = await requireSheetsUser(context);
        assertAdmin(profile);
      assertNavPermission(profile, "sheets");
      return readMongoStudentDirectory();
    }),
  );

export const getStudentSourceOptions=createServerFn({method:"GET"}).middleware([requireAuth]).handler(withSecurity(async({context}:{context:SheetsContext})=>{
 assertAdmin(await requireSheetsUser(context));
 return inspectStudentSourceTabs();
}));
export const saveStudentSource=createServerFn({method:"POST"}).middleware([requireAuth,requireSameOrigin]).validator(z.object({sheetId:z.number().int().nonnegative()})).handler(withSecurity(async({context,data}:{context:SheetsContext;data:{sheetId:number}})=>{
 const profile=await requireSheetsUser(context);assertAdmin(profile);
 try{
  const result=await configureStudentSource(data.sheetId,profile.id);
  await logActivity({actorId:profile.id,action:"student_source_configured",entityType:"student_source",details:{sheetName:result.sheetName,count:result.count}});
  return result;
 }catch(error){if(error instanceof StudentSourceError)throw new AppError(error.message,422);throw error;}
}));

export const syncCandidatePipelineCounts = createServerFn({ method: "POST" })
  .middleware([requireAuth, requireSameOrigin])
  .validator(z.object({ sheetName: sheetNameSchema }).optional())
  .handler(
    withSecurity(
      async ({
        context,
        data,
      }: {
        context: SheetsContext;
        data?: { sheetName?: string | undefined } | undefined;
      }) => {
        const profile = await requireSheetsUser(context);
        assertAdmin(profile);
        const sheetName = await resolveSheetName(data?.sheetName);
        const result = await syncPipelineCounts(sheetName);
        await logActivity({
          actorId: profile.id,
          action: "pipeline_counts_synced",
          entityType: "google_sheet",
          entityId: result.candidatesSheet,
          details: {
            candidatesSynced: result.candidatesSynced,
            companiesSynced: result.companiesSynced,
            ranges: [...result.candidateRanges, ...result.companyRanges].length,
          },
        });
        return result;
      },
    ),
  );

export const createSheetTab = createServerFn({ method: "POST" })
  .middleware([requireAuth, requireSameOrigin])
  .validator(
    z.object({
      name: z
        .string()
        .trim()
        .min(1)
        .max(100)
        .regex(/^[^\\/?*[\]:]+$/, "Sheet name cannot contain \\ / ? * [ ] :"),
      template: z.enum(["blank", "candidates", "companies", "applications"]),
    }),
  )
  .handler(
    withSecurity(
      async ({
        context,
        data,
      }: {
        context: SheetsContext;
        data: {
          name: string;
          template: "blank" | "candidates" | "companies" | "applications";
        };
      }) => {
        const profile = await requireSheetsUser(context);
        assertAdmin(profile);
        assertEditableSheetName(data.name);
        const result = await createPipelineSheet(data.name, data.template);
        await logActivity({
          actorId: profile.id,
          action: "sheet_tab_created",
          entityType: "google_sheet",
          entityId: result.name,
          details: { template: result.template, columnCount: result.headers.length },
        });
        return result;
      },
    ),
  );

// Re-exported so callers that only import the guard keep a single source of truth.
export { AppError };
