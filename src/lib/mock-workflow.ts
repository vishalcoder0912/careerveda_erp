import type { MockField } from "./mock-sheet";

export type WorkflowDepartment="HR"|"Backend";
export type MockAssignment={userId:string;name:string;department:string|null;permission?:"view"|"edit";assignedBy:string;assignedAt:string;message?:string;messageUpdatedAt?:string;messageUpdatedBy?:string};
export const MOCK_OUTCOMES=["Scheduled","Completed","Pending","Cancelled","Rescheduled","No show"] as const;
type Actor={id:string;role:string;department:string|null};
const statusKey=(value:string)=>value.trim().toLowerCase();
const cancelled=(value:string)=>["cancelled","canceled"].includes(statusKey(value));
export function mockWorkflowError(actor:Actor,assignments:MockAssignment[],beforeStatus:string,afterStatus:string,changes:MockField[],reason:string):string|null{
  if(actor.role==="admin")return null;
  const protectedFields=changes.filter(field=>["status","cancellationReason","feedback","cvReceived"].includes(field));
  if(!protectedFields.length)return null;
  const assigned=assignments.some(a=>a.userId===actor.id&&a.department===actor.department);
  if(!assigned)return "Assign this candidate to your account before updating interview outcomes.";
  const hr=actor.department==="HR";
  const backend=actor.department==="Backend";
  if(!hr&&!backend)return "Interview outcomes require an assigned HR or Backend member.";
  if(protectedFields.some(field=>field==="feedback"||field==="cvReceived")&&!hr)return "Interview feedback and CV status are managed by HR.";
  if(protectedFields.includes("status")){
    const next=statusKey(afterStatus);
    if(!MOCK_OUTCOMES.some(value=>statusKey(value)===next))return "Select a valid interview outcome.";
    if(cancelled(afterStatus)&&!backend)return "Only the assigned Backend member can cancel this interview.";
    if(!cancelled(afterStatus)&&!hr)return "Only the assigned HR member can record a non-cancelled interview outcome.";
    if(cancelled(beforeStatus)&&!cancelled(afterStatus))return "Ask an admin to reopen a cancelled interview.";
  }
  if(protectedFields.includes("cancellationReason")){
    if(cancelled(afterStatus)?!backend:!hr)return cancelled(afterStatus)?"Cancellation reason must be entered by assigned Backend.":"Pending reason must be entered by assigned HR.";
    if(!cancelled(afterStatus)&&statusKey(afterStatus)!=="pending"&&reason.trim())return "Set the interview status to Pending or Cancelled before entering a reason.";
  }
  if((protectedFields.includes("status")||protectedFields.includes("cancellationReason"))&&(cancelled(afterStatus)||statusKey(afterStatus)==="pending")){
    if(!reason.trim()||/^(na|n\/a|[-—–])$/i.test(reason.trim()))return "Enter the pending or cancellation reason together with the status.";
    if(protectedFields.includes("status")&&statusKey(beforeStatus)!==statusKey(afterStatus)&&!protectedFields.includes("cancellationReason"))return "Enter a new reason for this changed outcome using Edit record.";
  }
  return null;
}

/** Retain selected assignments, add new recipients and update instructions only
 * when a nonblank message is supplied. Unselected recipients are removed. */
export function mergeMockAssignments(
  previous:MockAssignment[],
  selectedIds:string[],
  eligible:Pick<MockAssignment,"userId"|"name"|"department">[],
  message:string,
  actorId:string,
  now:string,
  permissions?:Record<string,"view"|"edit">,
):MockAssignment[]{
  const old=new Map(previous.map(a=>[a.userId,a]));
  const available=new Map(eligible.map(a=>[a.userId,a]));
  const note=message.trim();
  return [...new Set(selectedIds)].map(id=>{
    const existing=old.get(id);
    const member=available.get(id);
    if(!member&&(!existing||note))throw new Error("Each new or messaged recipient must be an active eligible employee.");
    const assignment:MockAssignment=existing?{...existing,...(member??{})}:{...member!,assignedBy:actorId,assignedAt:now};
    if(permissions?.[id])assignment.permission=permissions[id];
    return note?{...assignment,message:note,messageUpdatedAt:now,messageUpdatedBy:actorId}:assignment;
  });
}

/** Explicit row grants are independent of sheet grants. A legacy assignment
 * can appear in the inbox only while its recipient already has sheet access. */
export function mockCandidateAccess(actor:Actor & {active?:boolean},assignments:MockAssignment[],sheetAccess:"admin"|"edit"|"view"|"none",sharedOnly=false):"admin"|"edit"|"view"|"none"{
  if(actor.active===false)return "none";
  if(actor.role==="admin")return "admin";
  const assignment=assignments.find(a=>a.userId===actor.id);
  const permission=assignment?.permission;
  if(permission==="view"||permission==="edit")return permission;
  if(sharedOnly&&!assignment)return "none";
  return sheetAccess==="edit"||sheetAccess==="view"?sheetAccess:"none";
}
