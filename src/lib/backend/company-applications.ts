import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAuth,requireSessionProfile,type SessionUser } from "./auth";
import { assertAdmin } from "./guards";
import { AppError,requireSameOrigin,withSecurity } from "./security";
import { getCollection } from "./mongo";
import { logActivity } from "./activity";
import { applicationIdentity,companyKeyFor,companyFields,validateCompanyRow,cleanCompanyValue,type CompanyImportRow } from "@/lib/company-import";
import { normalizePhone,normalizeSheetText } from "@/lib/sheet-quality";
import { studentIdentityMatch,type StudentIdentity } from "@/lib/student-identity";
type Context={user?:SessionUser;userId?:string};
type Doc={_id:string;companyKey:string;companyName:string;applicant:{name:string;email:string;phone:string;registrationNumber:string;city:string;qualification:string;experienceType:string};emailKey:string;phoneKey:string;nameKey:string;status:string;feedback:string;submittedAtRaw:string;interviewDate:string;interviewTime:string;sourceFields:{resumeRaw:string;photographRaw:string};importedAt:Date;importedBy:string};
const collection=()=>getCollection<Doc>("crm_company_applications");
const shape=Object.fromEntries(companyFields.map(k=>[k,z.string().max(k==="feedback"||k==="resumeRaw"||k==="photographRaw"?2000:300)])) as Record<keyof CompanyImportRow,z.ZodString>;
const rowSchema=z.object(shape);
const regexEscape=(value:string)=>value.replace(/[.*+?^$(){}|[\]\\]/g,"\\$&");
async function ensureIndexes(){
 const c=await collection();
 await Promise.all([c.createIndex({companyKey:1,_id:1}),c.createIndex({emailKey:1}),c.createIndex({phoneKey:1}),c.createIndex({nameKey:1})]);
 return c;
}
export const importCompanyApplications=createServerFn({method:"POST"}).middleware([requireAuth,requireSameOrigin]).validator(z.object({rows:z.array(rowSchema).min(1).max(25)})).handler(withSecurity(async({context,data}:{context:Context;data:{rows:CompanyImportRow[]}})=>{
 const profile=await requireSessionProfile(context);assertAdmin(profile);
 const {createHash}=await import("node:crypto");
 const docs=data.rows.map((input,i)=>{
  const r=Object.fromEntries(companyFields.map(k=>[k,cleanCompanyValue(input[k])])) as CompanyImportRow;
  try{validateCompanyRow(r);}catch(e){throw new AppError("Batch row "+(i+1)+": "+(e instanceof Error?e.message:"Invalid record"),400);}
  const doc:Doc={_id:createHash("sha256").update(applicationIdentity(r)).digest("hex"),companyKey:companyKeyFor(r.company),companyName:r.company,applicant:{name:r.name,email:r.email,phone:r.phone,registrationNumber:r.registrationNumber,city:r.city,qualification:r.qualification,experienceType:r.experienceType},emailKey:normalizeSheetText(r.email),phoneKey:normalizePhone(r.phone),nameKey:normalizeSheetText(r.name),status:r.status,feedback:r.feedback,submittedAtRaw:r.timestamp,interviewDate:r.interviewDate,interviewTime:r.interviewTime,sourceFields:{resumeRaw:r.resumeRaw,photographRaw:r.photographRaw},importedAt:new Date(),importedBy:profile.id};
  return doc;
 });
 const c=await ensureIndexes();
 const result=await c.bulkWrite(docs.map(doc=>({updateOne:{filter:{_id:doc._id},update:{$setOnInsert:doc},upsert:true}})),{ordered:true});
 await logActivity({actorId:profile.id,action:"company_applications_imported",entityType:"company_applications",details:{inserted:result.upsertedCount,existing:result.matchedCount}});
 return {inserted:result.upsertedCount,existing:result.matchedCount};
}));
const serialize=(r:Doc)=>({id:r._id,company:r.companyName,applicant:r.applicant,status:r.status,feedback:r.feedback,timestamp:r.submittedAtRaw,interviewDate:r.interviewDate,interviewTime:r.interviewTime,sourceFields:r.sourceFields});
export const listCompanyDirectory=createServerFn({method:"GET"}).middleware([requireAuth]).handler(withSecurity(async({context}:{context:Context})=>{
 assertAdmin(await requireSessionProfile(context));
 const c=await collection();
 const companies=await c.aggregate<{_id:string;name:string;submissions:number;rejected:number}>([{$group:{_id:"$companyKey",name:{$first:"$companyName"},submissions:{$sum:1},rejected:{$sum:{$cond:[{$in:[{$toLower:"$status"},["reject","rejected"]]},1,0]}}}},{$sort:{name:1}}]).toArray();
 return companies.map(({_id,...r})=>({key:_id,...r}));
}));
export const listCompanyApplications=createServerFn({method:"GET"}).middleware([requireAuth]).validator(z.object({company:z.string().max(300),search:z.string().trim().max(200).default(""),page:z.number().int().min(0).max(100000),limit:z.number().int().min(1).max(100).default(50)})).handler(withSecurity(async({context,data}:{context:Context;data:{company:string;search:string;page:number;limit:number}})=>{
 assertAdmin(await requireSessionProfile(context));
 const search=normalizeSheetText(data.search);
 const rx={$regex:regexEscape(search),$options:"i"};
 const filter={...(data.company?{companyKey:data.company}:{}),...(search?{$or:[{nameKey:rx},{emailKey:rx},{"applicant.phone":rx},{"applicant.registrationNumber":rx},{companyName:rx},{status:rx}]}:{})};
 const c=await collection();
 const [docs,total]=await Promise.all([c.find(filter).sort({_id:1}).skip(data.page*data.limit).limit(data.limit).toArray(),c.countDocuments(filter)]);
 return {rows:docs.map(serialize),total};
}));
/** Called only by the admin-authenticated Student 360 endpoint. */
export async function findStudentCompanyApplications(student:StudentIdentity){
 const email=normalizeSheetText(student.email),phone=normalizePhone(student.phone),name=normalizeSheetText(student.name);
 const clauses=[...(email&&email.includes("@")?[{emailKey:email}]:[]),...(phone.length>=10&&phone.length<=15?[{phoneKey:phone}]:[]),...(name?[{nameKey:name}]:[])];
 if(!clauses.length)return [];
 const docs=await (await collection()).find({$or:clauses}).limit(1001).toArray();
 if(docs.length>1000)throw new AppError("Too many student application matches to display",400);
 return docs.flatMap(r=>{
  const match=studentIdentityMatch(student,r.applicant);
  if(match==="none")return [];
  return [{key:"mongo-company:"+r._id,company:r.companyName,stage:r.status,date:r.interviewDate,time:r.interviewTime,interviewer:"",feedback:r.feedback,nextAction:"",source:"MongoDB · Company applications",match,name:r.applicant.name,submittedAt:r.submittedAtRaw}];
 });
}
