import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { candidateActivityScope } from "@/lib/crm-policy";
import { listSharedMockCandidates } from "@/lib/backend/mock-mongo";
import { listMyTasks } from "@/lib/backend/tasks";
import { listMyEodReports } from "@/lib/backend/eod";
import { useSessionProfile } from "@/lib/auth/session-context";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

export const Route = createFileRoute("/_app/app/")({
  component: MemberDashboard,
});

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <Card className="border-slate-200 shadow-none">
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium text-slate-500">{label}</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="text-3xl font-semibold text-slate-950">{value}</div>
      </CardContent>
    </Card>
  );
}

function MemberDashboard() {
  const profile = useSessionProfile();
  const scope=candidateActivityScope(profile);
  const tasksQ = useQuery({ queryKey: ["my-tasks"], queryFn: () => listMyTasks() });
  const eodQ = useQuery({ queryKey: ["my-eods"], queryFn: () => listMyEodReports() });
  const sharedQ=useQuery({queryKey:["admin-mock-interviews","mongodb",profile.id,"shared"],queryFn:()=>listSharedMockCandidates(),refetchInterval:15000,staleTime:0});
  const shared=sharedQ.error?[]:sharedQ.data?.records??[];
  const tasks = tasksQ.data ?? [];
  const eods = eodQ.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-950">
            Welcome, {profile.fullName}
          </h1>
          <p className="text-sm text-slate-500">
            Your workspace is private. Only you and Super Admin can see it unless you explicitly
            share an item.
          </p>
        </div>
        <Button asChild className="bg-blue-900 hover:bg-blue-800">
          <Link to="/app/submit-eod">Submit EOD</Link>
        </Button>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat
          label="My assigned tasks"
          value={tasks.filter((t) => t.status === "assigned").length}
        />
        <Stat label="In progress" value={tasks.filter((t) => t.status === "in_progress").length} />
        <Stat
          label="Completed tasks"
          value={tasks.filter((t) => t.status === "completed").length}
        />
        <Stat label="My EOD reports" value={eods.length} />
      </div>
      <Card className="border-slate-200 shadow-none">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3"><div><CardTitle className="text-base">My shared candidates</CardTitle><p className="mt-1 text-xs text-slate-500">Candidates and instructions assigned specifically to your account.</p></div><Button asChild variant="outline"><Link to="/app/shared">Open shared candidates</Link></Button></CardHeader>
        <CardContent className="space-y-3">
          {sharedQ.isLoading&&<p className="text-sm text-slate-500">Loading shared candidates…</p>}
          {sharedQ.error&&<p role="alert" className="text-sm text-red-700">{sharedQ.error.message}</p>}
          {sharedQ.data&&!sharedQ.error&&<><div className="grid grid-cols-3 gap-2">{[["Shared",shared.length],["Editable",shared.filter(r=>r.recordAccess==="edit").length],[scope.interviews?"Booking recorded":"Calling date recorded",shared.filter(r=>Boolean(scope.interviews?r.date:r.callingDate)).length]].map(([label,value])=><div key={label} className="rounded-lg border p-3"><p className="text-xs text-slate-500">{label}</p><p className="text-xl font-semibold">{value}</p></div>)}</div>
          {shared.slice(0,5).map(r=><div key={r.recordId} className="rounded-md border px-3 py-2"><div className="flex flex-wrap justify-between gap-2"><span className="text-sm font-medium">{r.name||"Unnamed candidate"}</span><Badge variant="outline">{r.recordAccess==="edit"?"Editor":"Viewer"}</Badge></div><p className="text-xs text-slate-500">{r.course||"Course NA"} · {scope.interviews?(r.date||"Interview date not recorded"):(r.callingDate||"Calling date not recorded")}{scope.interviews?(r.timeSlot?" · "+r.timeSlot:""):(r.callingStatus?" · "+r.callingStatus:"")}</p>{r.assignments.find(a=>a.userId===profile.id)?.message&&<p className="mt-1 whitespace-pre-wrap break-words text-xs">Instructions: {r.assignments.find(a=>a.userId===profile.id)?.message}</p>}</div>)}
          {!shared.length&&<p className="text-sm text-slate-500">No individual candidates have been shared with your account yet.</p>}</>}
        </CardContent>
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="border-slate-200 shadow-none">
          <CardHeader>
            <CardTitle className="text-base">Recent tasks</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {tasks.slice(0, 5).map((t) => (
              <div
                key={t.id}
                className="flex items-center justify-between rounded-md border border-slate-200 px-3 py-2"
              >
                <div>
                  <div className="text-sm font-medium text-slate-900">{t.title}</div>
                  <div className="text-xs text-slate-500">{t.priority} priority</div>
                </div>
                <Badge variant="outline">{t.status.replace("_", " ")}</Badge>
              </div>
            ))}
            {tasks.length === 0 ? (
              <div className="text-sm text-slate-500">No tasks assigned yet.</div>
            ) : null}
          </CardContent>
        </Card>
        <Card className="border-slate-200 shadow-none">
          <CardHeader>
            <CardTitle className="text-base">Recent EOD reports</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {eods.slice(0, 5).map((r) => (
              <div key={r.id} className="rounded-md border border-slate-200 px-3 py-2">
                <div className="flex items-center justify-between">
                  <div className="text-sm font-medium text-slate-900">{r.report_date}</div>
                  <Badge variant="secondary" className="bg-slate-100 text-slate-700">
                    Private
                  </Badge>
                </div>
                <div className="mt-1 line-clamp-2 text-xs text-slate-500">{r.completed_work}</div>
              </div>
            ))}
            {eods.length === 0 ? (
              <div className="text-sm text-slate-500">No EOD reports submitted yet.</div>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
