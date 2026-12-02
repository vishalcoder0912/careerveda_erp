import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAuth, requireSessionProfile, type SessionUser } from "./auth";
import { assertAdmin } from "./guards";
import { AppError, withSecurity } from "./security";
import { findStudentCompanyApplications } from "./company-applications";
import { readMongoStudent } from "./students-mongo";
import { getCollection } from "./mongo";
import { parseMockSheet, SHEET9_HEADERS } from "@/lib/mock-sheet";
import { studentIdentityMatch, type StudentIdentity } from "@/lib/student-identity";

type Match="verified"|"name-only";
type MockDetail={key:string;name:string;phone:string;email:string;date:string;time:string;status:string;feedback:string;reason:string;interviewer:string;score:string;cvReceived:string;source:string;match:Match};
async function mockDetails(student:StudentIdentity):Promise<MockDetail[]>{
 const docs=await (await getCollection<{_id:string;cells:string[]}>("crm_mock_interviews")).find({},{projection:{cells:1}}).limit(5001).toArray();
 if(docs.length>5000)throw new AppError("Mock dataset exceeds lookup limit",400);
 return docs.flatMap(doc=>parseMockSheet("Sheet9",[[...SHEET9_HEADERS],doc.cells]).records.flatMap(r=>{
  const match=studentIdentityMatch(student,r);
  if(match==="none")return [];
  return [{key:doc._id,name:r.name,phone:r.phone,email:r.email,date:r.date,time:r.timeSlot,status:r.status||r.interviewState,feedback:r.feedback,reason:r.cancellationReason,interviewer:r.interviewer,score:r.score,cvReceived:r.cvReceived,source:"MongoDB · Sheet9",match}];
 }));
}


export const getStudentProfile=createServerFn({method:"GET"}).middleware([requireAuth]).validator(z.object({id:z.string().min(1).max(200)})).handler(withSecurity(async ({context,data}:{context:{user?:SessionUser;userId?:string};data:{id:string}})=>{
 assertAdmin(await requireSessionProfile(context));
 const student=await readMongoStudent(data.id);
 if(!student)throw new AppError("Student enrollment not found. Refresh the directory.",404);
 const [mongo,companies]=await Promise.allSettled([mockDetails(student),findStudentCompanyApplications(student)]);
 const warnings:string[]=[];
 if(mongo.status==="rejected")warnings.push("MongoDB mock interview records could not be loaded.");
 if(companies.status==="rejected")warnings.push("MongoDB company applications could not be loaded.");
 return {student,placements:companies.status==="fulfilled"?companies.value:[],mocks:mongo.status==="fulfilled"?mongo.value:[],warnings,generatedAt:new Date().toISOString()};
}));
