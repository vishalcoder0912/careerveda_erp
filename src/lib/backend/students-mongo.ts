import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAuth,requireSessionProfile,type SessionUser } from "./auth";
import { assertAdmin } from "./guards";
import { AppError,requireSameOrigin,withSecurity } from "./security";
import { getCollection } from "./mongo";
import { logActivity } from "./activity";
import { normalizeStudentEnrollment,studentDuplicateKey,type StudentEnrollment,type StudentImportRow } from "@/lib/student-import";

import { enrollmentEmailKey } from "@/lib/duplicate-email";

type Context={user?:SessionUser;userId?:string};
type StudentDoc=Omit<ReturnType<typeof normalizeStudentEnrollment>,"identity">&{
 _id:string;source:{type:string;rowNumber?:number};createdAt:Date;updatedAt:Date;importedBy?:string;
};
const collection=()=>getCollection<StudentDoc>("crm_students");
const text=(value:unknown)=>typeof value==="string"?value:"";
function serialize(doc:StudentDoc):StudentEnrollment{
 return {id:String(doc._id),name:text(doc.name),email:text(doc.email),phone:text(doc.phone),course:text(doc.course),month:text(doc.month),dataQuality:Array.isArray(doc.dataQuality)?doc.dataQuality.filter((v):v is string=>typeof v==="string"):[],sourceRow:typeof doc.source?.rowNumber==="number"?doc.source.rowNumber:null};
}
export async function readMongoStudentDirectory(){
 const c=await collection();
 const docs=await c.find({}).sort({"source.rowNumber":1,_id:1}).limit(10001).toArray();
 if(docs.length>10000)throw new AppError("Student register exceeds 10,000 enrollments. Server-side pagination is required before loading this register.",422);
 return {students:docs.map(serialize),generatedAt:new Date().toISOString()};
}
export async function readMongoStudent(id:string){
 const doc=await (await collection()).findOne({_id:id});
 return doc?serialize(doc):null;
}
export const listMongoStudents=createServerFn({method:"GET"}).middleware([requireAuth]).handler(withSecurity(async({context}:{context:Context})=>{
 assertAdmin(await requireSessionProfile(context));
 return readMongoStudentDirectory();
}));
const rowSchema=z.object({name:z.string().max(500),email:z.string().max(500),phone:z.string().max(500),course:z.string().max(500),month:z.string().max(500)});
export const importMongoStudents=createServerFn({method:"POST"}).middleware([requireAuth,requireSameOrigin]).validator(z.object({rows:z.array(rowSchema).min(1).max(25)})).handler(withSecurity(async({context,data}:{context:Context;data:{rows:StudentImportRow[]}})=>{
 const profile=await requireSessionProfile(context);assertAdmin(profile);
 const {createHash}=await import("node:crypto");
 const now=new Date(),docs:StudentDoc[]=[];
 const seen=new Set<string>();let existing=0,inserted=0;
 for(const [index,row] of data.rows.entries()){
  let normalized:ReturnType<typeof normalizeStudentEnrollment>;
  try{normalized=normalizeStudentEnrollment(row);}catch(e){throw new AppError("Batch row "+(index+1)+": "+(e instanceof Error?e.message:"Invalid enrollment"),400);}
  const {identity: _identity,...fields}=normalized;
  const key=studentDuplicateKey(normalized);
  const id="student-enrollment:"+createHash("sha256").update(key).digest("hex");
  if(seen.has(id)){existing++;continue;}
  seen.add(id);
  docs.push({_id:id,...fields,source:{type:"student_csv_import"},createdAt:now,updatedAt:now,importedBy:profile.id});
 }
 const c=await collection();
 await Promise.all([c.createIndex({emailKey:1}),c.createIndex({phoneKey:1}),c.createIndex({nameKey:1}),c.createIndex({course:1,month:1})]);
 // Existing imports used a hash of every field. Check their normalized email
 // and enrollment before inserting the new deterministic email-based _id.
 for(const doc of docs){
  const key=enrollmentEmailKey(doc.email,doc.course,doc.month);
  if(key){
   const matches=await c.find({emailKey:doc.emailKey},{projection:{email:1,course:1,month:1}}).toArray();
   if(matches.some(match=>enrollmentEmailKey(text(match.email),text(match.course),text(match.month))===key)){
    existing++;continue;
   }
  }
  try{
   const result=await c.updateOne({_id:doc._id},{$setOnInsert:doc},{upsert:true});
   inserted+=result.upsertedCount;existing+=result.matchedCount;
  }catch(error){
   // A concurrent request may win the unique _id insert race.
   if(typeof error==="object"&&error!==null&&"code" in error&&error.code===11000&&await c.findOne({_id:doc._id},{projection:{_id:1}})){
    existing++;continue;
   }
   throw error;
  }
 }
 await logActivity({actorId:profile.id,action:"student_enrollments_imported",entityType:"student_enrollments",details:{inserted,existing}});
 return {inserted,existing};
}));
