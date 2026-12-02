import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAuth, requireSessionProfile, type SessionUser, type UserDoc } from "./auth";
import { assertAdmin } from "./guards";
import { requireSameOrigin, withSecurity, AppError } from "./security";
import { getCollection, parseObjectId } from "./mongo";
import { logActivity } from "./activity";

type Context={user?:SessionUser;userId?:string};
type Grant={_id:string;permission:"view"|"edit";grantedBy:string;updatedAt:Date};
const grants=()=>getCollection<Grant>("crm_mock_interview_access");

// The grant is for this MongoDB spreadsheet only, not general CRM or Google Sheets access.
export async function mockSheetAccess(profile:SessionUser):Promise<"admin"|"edit"|"view"|"none">{
  if(!profile.active)return "none";
  if(profile.role==="admin")return "admin";
  const grant=await (await grants()).findOne({_id:profile.id});
  return grant?.permission==="edit"||grant?.permission==="view"?grant.permission:"none";
}
export async function assertMockSheetAccess(profile:SessionUser,write=false){
  const access=await mockSheetAccess(profile);
  if(access==="none"||(write&&access==="view"))throw new AppError("Forbidden: Mock interview spreadsheet "+(write?"edit":"view")+" access required",403);
  return access;
}
export const getMyMockSheetAccess=createServerFn({method:"GET"}).middleware([requireAuth]).handler(withSecurity(async ({context}:{context:Context})=>{
  const access=await mockSheetAccess(await requireSessionProfile(context));
  return {access};
}));
export const listMockSheetRecipients=createServerFn({method:"GET"}).middleware([requireAuth]).handler(withSecurity(async ({context}:{context:Context})=>{
  assertAdmin(await requireSessionProfile(context));
  const users=await getCollection<UserDoc>("users");
  const members=await users.find({role:"member",active:{$ne:false}}).sort({fullName:1}).toArray();
  const current=await (await grants()).find({}).toArray();
  const byId=new Map(current.map(g=>[g._id,g.permission]));
  return members.map(u=>({id:String(u._id),name:u.fullName,email:u.email,department:u.department,permission:byId.get(String(u._id))??"none"}));
}));
export const setMockSheetRecipient=createServerFn({method:"POST"}).middleware([requireAuth,requireSameOrigin]).validator(z.object({userId:z.string().regex(/^[a-fA-F0-9]{24}$/),permission:z.enum(["none","view","edit"])})).handler(withSecurity(async ({context,data}:{context:Context;data:{userId:string;permission:"none"|"view"|"edit"}})=>{
  const profile=await requireSessionProfile(context);
  assertAdmin(profile);
  const id=await parseObjectId(data.userId);
  if(!id)throw new AppError("Invalid employee",400);
  const users=await getCollection<UserDoc>("users");
  const recipient=await users.findOne({_id:id,role:"member",active:{$ne:false}});
  if(!recipient)throw new AppError("Active member not found",404);
  const col=await grants();
  const key=String(recipient._id);
  if(data.permission==="none")await col.deleteOne({_id:key});
  else await col.updateOne({_id:key},{$set:{permission:data.permission,grantedBy:profile.id,updatedAt:new Date()}},{upsert:true});
  await logActivity({actorId:profile.id,action:"mock_sheet_permission_changed",entityType:"mock_interviews",entityId:"Sheet9",details:{recipientId:key,permission:data.permission}});
  return {ok:true};
}));
