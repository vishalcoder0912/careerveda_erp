import { AdminMockInterviews } from "@/components/app/AdminMockInterviews";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { listCompanyDirectory } from "@/lib/backend/company-applications";
import { useSessionProfile } from "@/lib/auth/session-context";
import { getAdminDashboard } from "@/lib/backend/admin";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";

export const Route = createFileRoute("/_app/admin/")({
  component: AdminDashboard,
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

function AdminDashboard() {
  const profile=useSessionProfile();
  const companiesQ=useQuery({queryKey:["company-applications",profile.id,"directory"],queryFn:()=>listCompanyDirectory(),refetchOnWindowFocus:true,staleTime:0});
  const { data, isLoading, error } = useQuery({
    queryKey: ["admin-dashboard"],
    queryFn: () => getAdminDashboard(),
  });
  if (isLoading) return <div className="text-sm text-slate-500">Loading dashboard...</div>;
  if (error || !data)
    return (
      <div className="text-sm text-red-600">
        Failed to load dashboard: {(error as Error)?.message}
      </div>
    );
  const { stats, team } = data;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-950">Admin Dashboard</h1>
        <p className="text-sm text-slate-500">
          Central visibility across the team. Member work remains private to each member unless
          explicitly shared.
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Total employees" value={stats.totalEmployees} />
        <Stat label="Tasks assigned today" value={stats.tasksAssignedToday} />
        <Stat label="Completed tasks" value={stats.completedTasks} />
        <Stat label="Pending tasks" value={stats.pendingTasks} />
        <Stat label="In-progress tasks" value={stats.inProgressTasks} />
        <Stat label="EOD submitted" value={stats.eodSubmitted} />
        <Stat label="EOD not submitted" value={stats.eodNotSubmitted} />
      </div>
      <Card className="border-slate-200 shadow-none"><CardHeader className="flex flex-row items-center justify-between gap-3"><div><CardTitle className="text-base">Company applications</CardTitle><p className="text-xs text-muted-foreground">Imported company placement records in MongoDB</p></div><Link to="/admin/companies" className="rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted">Open Companies</Link></CardHeader><CardContent>{companiesQ.error?<p role="alert" className="text-sm text-red-700">Unable to load company records: {companiesQ.error.message}</p>:companiesQ.isLoading?<p className="text-sm text-muted-foreground">Loading company records…</p>:<div className="grid gap-3 sm:grid-cols-2"><Stat label="Companies" value={companiesQ.data?.length??0}/><Stat label="Application submissions" value={companiesQ.data?.reduce((n,r)=>n+r.submissions,0)??0}/></div>}</CardContent></Card>
      <AdminMockInterviews />
      <Card className="border-slate-200 shadow-none">
        <CardHeader>
          <CardTitle className="text-base">Team overview</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Employee</TableHead>
                <TableHead>Department</TableHead>
                <TableHead>Tasks</TableHead>
                <TableHead>EOD</TableHead>
                <TableHead>Last activity</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {team.map((m) => (
                <TableRow key={m.id}>
                  <TableCell className="font-medium">
                    <Link
                      to="/admin/team/$userId"
                      params={{ userId: m.id }}
                      className="text-blue-800 hover:underline"
                    >
                      {m.fullName}
                    </Link>
                    <div className="text-xs text-slate-500 capitalize">{m.role}</div>
                  </TableCell>
                  <TableCell>{m.department || "—"}</TableCell>
                  <TableCell>
                    {m.taskCount}{" "}
                    <span className="text-xs text-slate-500">
                      ({m.completedCount} done / {m.pendingCount} open)
                    </span>
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={m.eodStatus === "submitted" ? "secondary" : "outline"}
                      className={
                        m.eodStatus === "submitted"
                          ? "bg-emerald-50 text-emerald-700"
                          : "text-amber-700 border-amber-200"
                      }
                    >
                      {m.eodStatus === "submitted" ? "Submitted" : "Pending"}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-slate-500">
                    {new Date(m.lastActivity).toLocaleString()}
                  </TableCell>
                </TableRow>
              ))}
              {team.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-center text-slate-500">
                    No team members found.
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
