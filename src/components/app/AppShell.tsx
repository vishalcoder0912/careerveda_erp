import { Link, Outlet, useRouter, useRouterState } from "@tanstack/react-router";
import {
  LayoutDashboard,
  CheckSquare,
  Users,
  FileText,
  Activity,
  Sheet,
  Settings,
  LogOut,
  Share2,
  ClipboardList,
  ContactRound,
  UsersRound,
  CalendarCheck2,
  Building2,
} from "lucide-react";
import { logoutFn } from "@/lib/backend/auth";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getMyMockSheetAccess } from "@/lib/backend/mock-access";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useSessionProfile } from "@/lib/auth/session-context";
import { canAccessHrInterviews } from "@/lib/crm-policy";
import type { NavPermission } from "@/lib/domain";

type NavItem = {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  permission?: NavPermission;
  show?: (profile: { role: string; department: string | null; email: string }) => boolean;
};

const hrInterviewsNav: NavItem = {
  to: "/hr-interviews",
  label: "HR Interviews",
  icon: CalendarCheck2,
  show: canAccessHrInterviews,
};

const adminNav: NavItem[] = [
  { to: "/admin", label: "Dashboard", icon: LayoutDashboard },
  { to: "/admin/tasks", label: "Tasks", icon: CheckSquare },
  { to: "/admin/team", label: "Team", icon: Users },
  { to: "/admin/eods", label: "EOD Reports", icon: FileText },
  { to: "/admin/activity", label: "Activity Logs", icon: Activity },
  { to: "/candidates", label: "Candidates", icon: ContactRound },
  { to: "/admin/companies", label: "Companies", icon: Building2 },
  { to: "/students", label: "Students", icon: UsersRound },
  { to: "/sheets", label: "Google Sheets", icon: Sheet },
  hrInterviewsNav,
  { to: "/admin/settings", label: "Settings", icon: Settings },
];

const memberNav: NavItem[] = [
  { to: "/app", label: "Dashboard", icon: LayoutDashboard },
  { to: "/app/tasks", label: "My Tasks", icon: CheckSquare },
  { to: "/app/submit-eod", label: "Submit EOD", icon: ClipboardList },
  { to: "/app/reports", label: "My Reports", icon: FileText },
  { to: "/app/activity", label: "My Activity", icon: Activity },
  { to: "/app/shared", label: "Shared With Me", icon: Share2 },
  { to: "/candidates", label: "Candidates", icon: ContactRound, permission: "candidates" },
  { to: "/sheets", label: "Google Sheets", icon: Sheet, permission: "sheets" },
  hrInterviewsNav,
];

export function AppShell() {
  const profile = useSessionProfile();
  const router = useRouter();
  const qc=useQueryClient();
  const mockAccess=useQuery({queryKey:["mock-sheet-access",profile.id],queryFn:()=>getMyMockSheetAccess(),enabled:profile.role!=="admin",refetchInterval:15000,staleTime:0});
  const sheetShared=!mockAccess.error&&!!mockAccess.data&&mockAccess.data.access!=="none";
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const nav = (profile.role === "admin" ? adminNav : memberNav).filter(
    (item) =>
      (!item.permission || profile.navPermissions?.[item.permission] || (item.to==="/candidates"&&sheetShared)) &&
      (!item.show || item.show(profile) || (item.to==="/hr-interviews"&&sheetShared)),
  );

  async function logout() {
    await logoutFn();
    await qc.cancelQueries({queryKey:["admin-mock-interviews"]});
    qc.removeQueries({queryKey:["admin-mock-interviews"]});
    qc.removeQueries({queryKey:["mock-sheet-access"]});
    qc.removeQueries({queryKey:["mock-sheet-recipients"]});
    await qc.cancelQueries({queryKey:["company-applications"]});
    qc.removeQueries({queryKey:["company-applications"]});
    await qc.cancelQueries({queryKey:["student-profile"]});
    await qc.cancelQueries({queryKey:["students"]});
    await qc.cancelQueries({queryKey:["student-source-options"]});
    qc.removeQueries({queryKey:["student-source-options"]});
    qc.removeQueries({queryKey:["student-profile"]});
    qc.removeQueries({queryKey:["students"]});
    await router.invalidate();
    await router.navigate({ to: "/login" });
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <div className="flex min-h-screen">
        <aside className="hidden w-64 shrink-0 border-r border-slate-200 bg-white md:flex md:flex-col">
          <div className="border-b border-slate-200 px-6 py-5">
            <div className="text-sm font-semibold tracking-tight text-blue-950">Team Workspace</div>
            <div className="mt-1 text-xs text-slate-500">Private Task & EOD System</div>
          </div>
          <nav className="flex-1 space-y-1 px-3 py-4">
            {nav.map((item) => {
              const Icon = item.icon;
              const active =
                pathname === item.to ||
                (item.to !== "/app" && item.to !== "/admin" && pathname.startsWith(item.to));
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={cn(
                    "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                    active
                      ? "bg-blue-50 text-blue-900"
                      : "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
                  )}
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </Link>
              );
            })}
          </nav>
          <div className="border-t border-slate-200 p-4">
            <div className="mb-3 rounded-md bg-slate-50 px-3 py-2">
              <div className="truncate text-sm font-medium text-slate-900">{profile.fullName}</div>
              <div className="text-xs text-slate-500 capitalize">
                {profile.role}
                {profile.department ? ` · ${profile.department}` : ""}
              </div>
            </div>
            {!profile.demo ? (
              <Button variant="outline" className="w-full justify-start" onClick={logout}>
                <LogOut className="h-4 w-4" />
                Sign out
              </Button>
            ) : null}
          </div>
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 md:px-6">
            <div>
              <div className="flex items-center gap-2">
                <div className="text-sm font-medium text-slate-900">
                  {profile.role === "admin" ? "Super Admin" : "My Workspace"}
                </div>
                {profile.demo ? (
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800">
                    Demo mode
                  </span>
                ) : null}
              </div>
              <div className="text-xs text-slate-500">
                Private by default. Shared only when explicitly allowed.
              </div>
            </div>
            {!profile.demo ? (
              <Button variant="ghost" size="sm" className="md:hidden" onClick={logout}>
                <LogOut className="h-4 w-4" /> Sign out
              </Button>
            ) : null}
          </header>
          <main className="flex-1 px-4 py-6 md:px-6">
            <Outlet />
          </main>
        </div>
      </div>
    </div>
  );
}
