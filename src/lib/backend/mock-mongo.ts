import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAuth, requireSessionProfile, type SessionUser, type UserDoc } from "./auth";
import { assertAdmin } from "./guards";
import { assertMockSheetAccess, mockSheetAccess } from "./mock-access";
import { requireSameOrigin, withSecurity, AppError } from "./security";
import { getCollection, parseObjectId } from "./mongo";
import { logActivity } from "./activity";
import { parseMockSheet, SHEET9_HEADERS, resolveMockColumn, summarizeMockRecords, type MockField } from "@/lib/mock-sheet";
import { mergeMockAssignments, mockCandidateAccess, mockWorkflowError, type MockAssignment } from "@/lib/mock-workflow";
import { validateMockImportRow } from "@/lib/mock-import";
type Context={user?:SessionUser;userId?:string};
type Doc={_id:string;serial:string;cells:string[];version:number;updatedAt:Date;updatedBy:string;assignments?:MockAssignment[]};
const collection=()=>getCollection<Doc>("crm_mock_interviews");
const headers=[...SHEET9_HEADERS];
const dataset="Sheet9";
export const importMongoMockRows=createServerFn({method:"POST"}).middleware([requireAuth,requireSameOrigin]).validator(z.object({rows:z.array(z.array(z.string().max(2000)).length(16)).min(1).max(100)})).handler(withSecurity(async ({context,data}:{context:Context;data:{rows:string[][]}})=>{
 const profile=await requireSessionProfile(context);assertAdmin(profile);
 const seen=new Set<string>();
 const docs=data.rows.map((input,index)=>{
  const cells=input.map(v=>v.trim());
  try{validateMockImportRow(cells,index+1);}catch(error){throw new AppError(error instanceof Error?error.message:"Invalid candidate row",400);}
  const serial=cells[0]!;
  if(seen.has(serial))throw new AppError("Duplicate serial number in import batch: "+serial,400);
  seen.add(serial);
  return {_id:dataset+":"+serial,serial,cells,version:1,updatedAt:new Date(),updatedBy:profile.id};
 });
 const col=await collection();
 // Re-import is deliberately insert-only: never overwrite an edited candidate.
 const result=await col.bulkWrite(docs.map(doc=>({updateOne:{filter:{_id:doc._id},update:{$setOnInsert:doc},upsert:true}})),{ordered:true});
 await logActivity({actorId:profile.id,action:"mock_mongo_import",entityType:"mock_interviews",entityId:dataset,details:{inserted:result.upsertedCount,existing:result.matchedCount}});
 return {inserted:result.upsertedCount,existing:result.matchedCount};
}));
function serializeRows(docs:Doc[],profile:SessionUser,sheetAccess:"admin"|"edit"|"view"|"none",sharedOnly=false){
 const records=docs.sort((a,b)=>Number(a.serial)-Number(b.serial)).flatMap(doc=>{
   const access=mockCandidateAccess(profile,doc.assignments??[],sheetAccess,sharedOnly);
   if(access==="none")return [];
   const assignments=(doc.assignments??[]).filter(a=>!sharedOnly||profile.role==="admin"||a.userId===profile.id).map(a=>profile.role==="admin"||a.userId===profile.id?a:{userId:a.userId,name:a.name,department:a.department,permission:a.permission,assignedBy:a.assignedBy,assignedAt:a.assignedAt});
   return parseMockSheet(dataset,[headers,doc.cells]).records.map(record=>({...record,recordId:doc._id,version:doc.version,rowNumber:Number(doc.serial)+1,sourceVersion:"",assignments,recordAccess:access}));
 });
 return {access:sheetAccess,records,summary:summarizeMockRecords(records),generatedAt:new Date().toISOString()};
}
export const listMongoMockRows=createServerFn({method:"GET"}).middleware([requireAuth]).handler(withSecurity(async ({context}:{context:Context})=>{
 const profile=await requireSessionProfile(context);
 const access=await assertMockSheetAccess(profile);
 const docs=await (await collection()).find({}).sort({_id:1}).limit(5001).toArray();
 if(docs.length>5000)throw new AppError("Dataset exceeds dashboard limit; server pagination required",400);
 return serializeRows(docs,profile,access);
}));
export const listSharedMockCandidates=createServerFn({method:"GET"}).middleware([requireAuth]).handler(withSecurity(async ({context}:{context:Context})=>{
 const profile=await requireSessionProfile(context);
 if(!profile.active)throw new AppError("Forbidden",403);
 const sheetAccess=await mockSheetAccess(profile);
 const hasSheet=sheetAccess==="admin"||sheetAccess==="edit"||sheetAccess==="view";
 const recipient=hasSheet?{userId:profile.id}:{userId:profile.id,permission:{$in:["view","edit"]}};
 const docs=await (await collection()).find({assignments:{$elemMatch:recipient}}).sort({_id:1}).limit(5001).toArray();
 if(docs.length>5000)throw new AppError("Shared dataset exceeds dashboard limit",400);
 return serializeRows(docs,profile,sheetAccess,true);
}));
async function getEditableCandidate(profile:SessionUser,recordId:string,version:number){
 const col=await collection();
 const doc=await col.findOne({_id:recordId});
 const access=mockCandidateAccess(profile,doc?.assignments??[],await mockSheetAccess(profile));
 if(!doc||(access!=="admin"&&access!=="edit"))throw new AppError("Forbidden: Candidate edit access required",403);
 if(doc.version!==version)throw new AppError("Record changed; refresh before editing",409);
 return {col,doc};
}
export const updateMongoMockField=createServerFn({method:"POST"}).middleware([requireAuth,requireSameOrigin]).validator(z.object({recordId:z.string().regex(/^Sheet9:[1-9][0-9]{0,8}$/),version:z.number().int().positive(),field:z.string().max(40),value:z.string().max(2000)})).handler(withSecurity(async ({context,data}:{context:Context;data:{recordId:string;version:number;field:string;value:string}})=>{
 const profile=await requireSessionProfile(context);
 if(!Object.prototype.hasOwnProperty.call({name:1,phone:1,email:1,course:1,month:1,callingDate:1,message:1,callingStatus:1,callingRemark:1,date:1,timeSlot:1,status:1,cancellationReason:1,feedback:1,cvReceived:1},data.field))throw new AppError("Field is not editable",400);
 const column=resolveMockColumn(headers,data.field as MockField);
 if(column<1)throw new AppError("Field is not editable",400);
 const {col,doc}=await getEditableCandidate(profile,data.recordId,data.version);
 const cells=[...doc.cells];cells[column]=/^(na|n\/a)$/i.test(data.value.trim())?"":data.value.trim();

 const workflowError=mockWorkflowError(profile,doc.assignments??[],doc.cells[12]??"",cells[12]??"",[data.field as MockField],cells[13]??"");
 if(workflowError)throw new AppError(workflowError,403);
 if(!parseMockSheet(dataset,[headers,cells]).records.length)throw new AppError("Keep at least one candidate identity field",400);
 const result=await col.updateOne({_id:doc._id,version:doc.version},{$set:{cells,updatedAt:new Date(),updatedBy:profile.id},$inc:{version:1}});
 if(!result.matchedCount)throw new AppError("Record changed; refresh before editing",409);
 await logActivity({actorId:profile.id,action:"mock_mongo_edit",entityType:"mock_interviews",entityId:doc._id,details:{field:data.field}});
 return {ok:true};
}));

const editableFields=["name","phone","email","course","month","callingDate","message","callingStatus","callingRemark","date","timeSlot","status","cancellationReason","feedback","cvReceived"] as const;
export const updateMongoMockRecord=createServerFn({method:"POST"}).middleware([requireAuth,requireSameOrigin]).validator(z.object({
 recordId:z.string().regex(/^Sheet9:[1-9][0-9]{0,8}$/),version:z.number().int().positive(),
 changes:z.array(z.object({field:z.enum(editableFields),value:z.string().max(2000)})).min(1).max(15)
})).handler(withSecurity(async ({context,data}:{context:Context;data:{recordId:string;version:number;changes:{field:typeof editableFields[number];value:string}[]}})=>{
 const profile=await requireSessionProfile(context);
 const {col,doc}=await getEditableCandidate(profile,data.recordId,data.version);
 const cells=[...doc.cells];
 const seen=new Set<string>();
 for(const change of data.changes){
   if(seen.has(change.field))throw new AppError("Duplicate field",400);
   seen.add(change.field);
   const index=resolveMockColumn(headers,change.field);
   if(index<1)throw new AppError("Invalid editable column",400);
   cells[index]=/^(na|n\/a)$/i.test(change.value.trim())?"":change.value.trim();
 }

 const workflowError=mockWorkflowError(profile,doc.assignments??[],doc.cells[12]??"",cells[12]??"",[...seen] as MockField[],cells[13]??"");
 if(workflowError)throw new AppError(workflowError,403);
 if(!parseMockSheet(dataset,[headers,cells]).records.length)throw new AppError("Keep at least one candidate identity field",400);
 const result=await col.updateOne({_id:doc._id,version:doc.version},{$set:{cells,updatedAt:new Date(),updatedBy:profile.id},$inc:{version:1}});
 if(!result.matchedCount)throw new AppError("Record changed; refresh and reopen the editor",409);
 await logActivity({actorId:profile.id,action:"mock_mongo_edit",entityType:"mock_interviews",entityId:doc._id,details:{fields:[...seen]}});
 return {ok:true};
}));

const assignmentSchema=z.object({
 recordId:z.string().regex(/^Sheet9:[1-9][0-9]{0,8}$/),
 version:z.number().int().positive(),
 recipients:z.array(z.object({userId:z.string().regex(/^[a-f0-9]{24}$/),permission:z.enum(["view","edit"])})).max(100),
 message:z.string().trim().max(2000).default("")
});
export const assignMongoMockCandidate=createServerFn({method:"POST"}).middleware([requireAuth,requireSameOrigin]).validator(assignmentSchema).handler(withSecurity(async ({context,data}:{context:Context;data:z.infer<typeof assignmentSchema>})=>{
 const profile=await requireSessionProfile(context);assertAdmin(profile);
 const userIds=data.recipients.map(r=>r.userId);
 if(new Set(userIds).size!==userIds.length)throw new AppError("Duplicate employee selection",400);
 if(data.message&&!userIds.length)throw new AppError("Select at least one employee to send instructions",400);
 const col=await collection();
 const doc=await col.findOne({_id:data.recordId,version:data.version});
 if(!doc)throw new AppError("Record changed; refresh before assigning",409);
 const ids=await Promise.all(userIds.map(id=>parseObjectId(id)));
 const validIds=ids.filter((id):id is NonNullable<typeof id>=>Boolean(id));
 const users=await (await getCollection<UserDoc>("users")).find({_id:{$in:validIds},active:{$ne:false},role:"member"}).toArray();
 if(users.length!==userIds.length)throw new AppError("Select only active employees",400);
 const eligible:Pick<MockAssignment,"userId"|"name"|"department">[]=users.map(u=>({userId:String(u._id),name:u.fullName,department:u.department??null}));
 const permissions=Object.fromEntries(data.recipients.map(r=>[r.userId,r.permission]));
 let assignments:MockAssignment[];
 try{assignments=mergeMockAssignments(doc.assignments??[],userIds,eligible,data.message,profile.id,new Date().toISOString(),permissions);}
 catch(error){throw new AppError(error instanceof Error?error.message:"Invalid assignment",400);}
 const result=await col.updateOne({_id:doc._id,version:doc.version},{$set:{assignments,updatedAt:new Date(),updatedBy:profile.id},$inc:{version:1}});
 if(!result.matchedCount)throw new AppError("Record changed; refresh before assigning",409);
 await logActivity({actorId:profile.id,action:"mock_candidate_assigned",entityType:"mock_interviews",entityId:doc._id,details:{recipients:data.recipients,removedIds:(doc.assignments??[]).filter(a=>!userIds.includes(a.userId)).map(a=>a.userId),hasMessage:Boolean(data.message)}});
 return {ok:true};
}));
