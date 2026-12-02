import { createServerFn } from "@tanstack/react-start";
import { requireAuth, requireSessionProfile, type SessionUser } from "./auth";
import { assertAdmin } from "./guards";
import { withSecurity, requireSameOrigin } from "./security";
import { z } from "zod";
import { listSheetTabs, readMockInterviewWorkbook, editMockInterviewCell } from "./google-sheets";
import { parseMockSheet, inspectMockHeaders, uniqueMockRecords, summarizeMockRecords, mockFieldNames, type MockField } from "@/lib/mock-sheet";
type AuthContext = { user?: SessionUser; userId?: string };
export const listAdminMockSheets = createServerFn({method:"GET"}).middleware([requireAuth]).handler(withSecurity(async ({context}:{context:AuthContext})=>{
  assertAdmin(await requireSessionProfile(context));
  return (await listSheetTabs()).tabs;
}));
const selectionSchema = z.object({sheetName:z.string().min(1).max(100).optional()});
export const getAdminMockInterviews = createServerFn({method:"GET"}).middleware([requireAuth]).validator(selectionSchema).handler(withSecurity(async ({context,data}:{context:AuthContext;data:z.infer<typeof selectionSchema>})=>{
  const profile=await requireSessionProfile(context);
  assertAdmin(profile);
  const tabs=await readMockInterviewWorkbook(data.sheetName);
  const parsed=tabs.map(tab=>({tab,parsed:parseMockSheet(tab.sheetName,tab.rows)}));
  const relevant=parsed.filter(item=>Boolean(data.sheetName) || item.parsed.headerCount>0 || /mock/i.test(item.tab.sheetName));
  const records=uniqueMockRecords(relevant.flatMap(item=>item.parsed.records));
  return {records, summary:summarizeMockRecords(records), sources:relevant.map(({tab,parsed})=>({sheetName:tab.sheetName,basicFilter:tab.basicFilter,filterViews:tab.filterViews,headerCount:parsed.headerCount,headerDiagnostic:inspectMockHeaders(tab.rows),rawRows:tab.rows.length,nonblankRows:tab.rows.filter(row=>row.some(cell=>cell.trim())).length,maxColumns:tab.rows.reduce((max,row)=>Math.max(max,row.length),0),skipped:parsed.skipped,rows:parsed.records.length})), scannedTabs:tabs.length, generatedAt:new Date().toISOString()};
}));

import { logActivity } from "./activity";

const editSchema=z.object({sheetName:z.string().min(1).max(100),rowNumber:z.number().int().min(2).max(1000000),headerRow:z.number().int().min(1),sourceVersion:z.string().max(200000),field:z.string().refine(v=>mockFieldNames.includes(v as MockField)&&v!=="id"),value:z.string().max(10000)});
export const updateAdminMockField=createServerFn({method:"POST"}).middleware([requireAuth,requireSameOrigin]).validator(editSchema).handler(withSecurity(async ({context,data}:{context:AuthContext;data:z.infer<typeof editSchema>})=>{
 const profile=await requireSessionProfile(context);
 assertAdmin(profile);
 const result=await editMockInterviewCell({...data,field:data.field as MockField});
 await logActivity({actorId:profile.id,action:"mock_field_updated",entityType:"google_sheet",entityId:result.range,details:{field:result.field}});
 return result;
}));
