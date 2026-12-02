import { useQuery } from "@tanstack/react-query";
import { getStudentProfile } from "@/lib/backend/student-profile";
import { useSessionProfile } from "@/lib/auth/session-context";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CalendarDays, Building2, MessageSquare, RefreshCw } from "lucide-react";

import type { StudentEnrollment } from "@/lib/student-import";
type StudentSelection=StudentEnrollment;
const display=(value:string)=>value||"Not recorded";
function MatchLabel({match}:{match:"verified"|"name-only"}){
 return <Badge variant="outline" className={match==="verified"?"border-emerald-300 text-emerald-800":"border-amber-300 text-amber-800"}>{match==="verified"?"Identity matched":"Name only · verify"}</Badge>;
}
function Field({label,value}:{label:string;value:string}){
 return <div className="min-w-0"><dt className="text-xs font-medium text-muted-foreground">{label}</dt><dd className="mt-1 whitespace-pre-wrap break-words text-sm">{display(value)}</dd></div>;
}
export function StudentProfile({student,onClose}:{student:StudentSelection|null;onClose:()=>void}){
 const profile=useSessionProfile();
 const q=useQuery({queryKey:["student-profile",profile.id,student?.id],queryFn:()=>{
  if(!student)throw new Error("Select a student first");
  return getStudentProfile({data:{id:student.id}});
 },enabled:Boolean(student)&&profile.role==="admin",staleTime:0,refetchOnWindowFocus:true,refetchOnMount:"always",retry:false,refetchInterval:query=>student&&!query.state.error?15000:false});
 const data=q.error?undefined:q.data;
 const confirmed=data?.placements.filter(r=>r.match==="verified")??[];
 const possible=data?.placements.filter(r=>r.match==="name-only")??[];
 const mocks=data?.mocks??[];
 return <Dialog open={Boolean(student)} onOpenChange={open=>{if(!open)onClose();}}><DialogContent className="w-[95vw] max-w-5xl max-h-[90dvh] overflow-y-auto p-4 sm:p-6">
  <DialogHeader><DialogTitle>Student 360 · {student?.name||"Student profile"}</DialogTitle><DialogDescription>Enrollment, company interview alignment and mock interview feedback from MongoDB.</DialogDescription></DialogHeader>
  {student&&<div className="space-y-4">
   <div className="flex flex-wrap items-center justify-between gap-2"><Badge variant="outline">MongoDB · Student enrollment</Badge><Button size="sm" variant="outline" disabled={q.isFetching} onClick={()=>q.refetch()}><RefreshCw className={q.isFetching?"size-4 animate-spin":"size-4"}/> Refresh details</Button></div>
   <section className="rounded-xl border p-4"><h3 className="mb-3 text-sm font-semibold">Student details</h3><dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"><Field label="Name" value={(data?.student??student).name}/><Field label="Email" value={(data?.student??student).email}/><Field label="Phone" value={(data?.student??student).phone}/><Field label="Course" value={(data?.student??student).course}/><Field label="Intake month" value={(data?.student??student).month}/></dl></section>
   {q.isLoading&&<p role="status" className="text-sm text-muted-foreground">Loading company and mock interview records…</p>}
   {q.error&&<p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{q.error.message}</p>}
   {data&&<>
    {data.warnings.length>0&&<div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><p className="font-semibold">Some sources could not be verified</p>{data.warnings.map(w=><p key={w}>{w}</p>)}<p className="text-xs">Missing results may not mean that no records exist.</p></div>}
    <div className="grid gap-2 sm:grid-cols-3">{[["Companies matched",new Set(confirmed.map(r=>r.company.trim().toLowerCase())).size],["Matched interview dates",confirmed.filter(r=>Boolean(r.date)).length],["Matched mock records",mocks.filter(r=>r.match==="verified").length]].map(([label,value])=><div key={label} className="rounded-lg border bg-muted/20 p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="text-2xl font-semibold">{value}</p></div>)}</div>
    <section className="space-y-3"><h3 className="flex items-center gap-2 font-semibold"><Building2 className="size-4"/> Company applications & interview alignment</h3>
     {!confirmed.length&&<p className="rounded-lg border p-3 text-sm text-muted-foreground">No identity-matched company records found.</p>}
     {confirmed.map(r=><article key={r.key} className="space-y-2 rounded-lg border p-3"><div className="flex flex-wrap items-center justify-between gap-2"><p className="font-semibold">{r.company}</p><MatchLabel match={r.match}/></div><p className="text-xs text-muted-foreground">{r.source}</p><dl className="grid gap-3 sm:grid-cols-2"><Field label="Interview stage" value={r.stage}/><Field label="Interview date" value={r.date}/>{r.submittedAt&&<Field label="Application submitted" value={r.submittedAt}/>}<Field label="Interview time" value={r.time}/><Field label="Interviewer" value={r.interviewer}/><Field label="Company / call feedback" value={r.feedback}/><Field label="Next action" value={r.nextAction}/></dl></article>)}
     {possible.length>0&&<div className="space-y-2 rounded-lg border border-amber-200 p-3"><h4 className="text-sm font-semibold text-amber-800">Possible company / schedule matches by name ({possible.length})</h4><p className="text-xs text-muted-foreground">These records do not establish the student's identity. Verify before relying on them; they are excluded from matched counts.</p>{possible.map(r=><article key={r.key} className="space-y-2 rounded-md border p-3"><div className="flex flex-wrap justify-between gap-2"><p className="font-medium">{r.company}</p><MatchLabel match={r.match}/></div><p className="text-xs text-muted-foreground">{r.name||"Name missing"} · {r.source}</p><dl className="grid gap-3 sm:grid-cols-2"><Field label="Interview stage" value={r.stage}/><Field label="Interview date" value={r.date}/>{r.submittedAt&&<Field label="Application submitted" value={r.submittedAt}/>}<Field label="Time" value={r.time}/><Field label="Interviewer" value={r.interviewer}/><Field label="Feedback / notes" value={r.feedback}/><Field label="Next action" value={r.nextAction}/></dl></article>)}</div>}
    </section>
    <section className="space-y-3"><h3 className="flex items-center gap-2 font-semibold"><MessageSquare className="size-4"/> Mock interview feedback</h3>
     {!mocks.length&&<p className="rounded-lg border p-3 text-sm text-muted-foreground">No matching mock interview records found in the loaded sources.</p>}
     {[...mocks].sort((a,b)=>Number(b.match==="verified")-Number(a.match==="verified")).map(r=><article key={r.key} className="space-y-3 rounded-lg border p-3"><div className="flex flex-wrap justify-between gap-2"><div><p className="text-sm font-semibold">{r.source}</p><p className="text-xs text-muted-foreground">{r.name||"Unnamed candidate"}</p></div><MatchLabel match={r.match}/></div>{r.match==="name-only"&&<p className="text-xs text-amber-800">Unverified name match. Confirm the identity before using this feedback.</p>}<dl className="grid gap-3 sm:grid-cols-2"><Field label="Mock interview status" value={r.status}/><Field label="Mock date" value={r.date}/><Field label="Time slot" value={r.time}/><Field label="Interviewer" value={r.interviewer}/><Field label="Score" value={r.score}/><Field label="CV received" value={r.cvReceived}/><div className="sm:col-span-2"><Field label="Pending / cancellation reason" value={r.reason}/></div><div className="sm:col-span-2 rounded-md bg-muted/30 p-3"><Field label="Mock interview feedback" value={r.feedback}/></div></dl></article>)}
    </section>
    <p className="flex items-center gap-2 text-xs text-muted-foreground"><CalendarDays className="size-3"/> Last checked: {new Date(data.generatedAt).toLocaleString()}</p>
   </>}
  </div>}
 </DialogContent></Dialog>;
}
