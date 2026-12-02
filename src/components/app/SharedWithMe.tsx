import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { format, isToday, isYesterday, parseISO } from "date-fns";
import { ArrowRight, CalendarDays, Share2 } from "lucide-react";
import { AdminMockInterviews } from "@/components/app/AdminMockInterviews";
import { useSessionProfile } from "@/lib/auth/session-context";
import { getCandidateSharingView } from "@/lib/backend/candidate-sharing";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

type ShareDateRange = "all" | "today" | "7d" | "30d";
type ShareSort = "newest" | "oldest";

const RANGE_OPTIONS: { value: ShareDateRange; label: string }[] = [
  { value: "all", label: "All time" },
  { value: "today", label: "Shared today" },
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
];

const DAY_MS = 24 * 60 * 60 * 1000;

function shareTime(value: string | null): number | null {
  if (!value) return null;
  const time = parseISO(value).getTime();
  return Number.isNaN(time) ? null : time;
}

function inRange(value: string | null, range: ShareDateRange): boolean {
  if (range === "all") return true;
  const time = shareTime(value);
  if (time === null) return false;
  if (range === "today") return isToday(new Date(time));
  const days = range === "7d" ? 7 : 30;
  return Date.now() - time <= days * DAY_MS;
}

function dayKey(value: string | null): string {
  const time = shareTime(value);
  return time === null ? "unknown" : format(new Date(time), "yyyy-MM-dd");
}

function dayLabel(value: string | null): string {
  const time = shareTime(value);
  if (time === null) return "Date not recorded";
  const date = new Date(time);
  if (isToday(date)) return "Today";
  if (isYesterday(date)) return "Yesterday";
  return format(date, "dd MMM yyyy");
}

export function SharedWithMe() {
  const profile=useSessionProfile();
  const [legacy,setLegacy]=useState(false);
  const legacyAllowed=profile.role==="admin"||profile.navPermissions.shared;
  return <div className="min-w-0 space-y-4">
    <div><h1 className="text-2xl font-semibold tracking-tight text-slate-950">Shared With Me</h1><p className="mt-1 text-sm text-slate-500">Mock interview candidates shared directly with your account, including your work instructions and edit permissions.</p></div>
    <div className="flex flex-wrap items-center gap-2"><Button type="button" variant={legacy?"outline":"default"} onClick={()=>setLegacy(false)}>Shared candidates (MongoDB)</Button>{legacyAllowed&&<Button type="button" variant={legacy?"default":"outline"} onClick={()=>setLegacy(true)}>Other shared resources (Google Sheets)</Button>}</div>
    {legacy&&legacyAllowed?<LegacySharedResources/>:<AdminMockInterviews mode="shared"/>}
  </div>;
}
function LegacySharedResources() {
  const profile=useSessionProfile();
  const [range, setRange] = useState<ShareDateRange>("all");
  const [sort, setSort] = useState<ShareSort>("newest");
  const viewQ = useQuery({
    queryKey: ["candidates-pipeline", profile.id],
    queryFn: () => getCandidateSharingView(),
    refetchOnWindowFocus: false,
  });
  const candidates = useMemo(() => viewQ.data?.candidates ?? [], [viewQ.data]);
  const companies = useMemo(() => viewQ.data?.companies ?? [], [viewQ.data]);
  const visibleCompanies = useMemo(() => {
    return companies
      .filter((company) => company.isSharedWithViewer && inRange(company.sharedAt, range))
      .sort((a, b) => {
        const aTime = shareTime(a.sharedAt) ?? 0;
        const bTime = shareTime(b.sharedAt) ?? 0;
        return sort === "newest" ? bTime - aTime : aTime - bTime;
      });
  }, [companies, range, sort]);

  const visible = useMemo(() => {
    return candidates
      .filter((candidate) => inRange(candidate.sharedAt, range))
      .sort((a, b) => {
        const aTime = shareTime(a.sharedAt) ?? 0;
        const bTime = shareTime(b.sharedAt) ?? 0;
        return sort === "newest" ? bTime - aTime : aTime - bTime;
      });
  }, [candidates, range, sort]);

  const groups = useMemo(() => {
    const grouped = new Map<string, typeof visible>();
    for (const candidate of visible) {
      const key = dayKey(candidate.sharedAt);
      const rows = grouped.get(key) ?? [];
      rows.push(candidate);
      grouped.set(key, rows);
    }
    return [...grouped.entries()].map(([key, rows]) => ({
      key,
      label: dayLabel(rows[0]?.sharedAt ?? null),
      rows,
    }));
  }, [visible]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-950">Other shared resources · Google Sheets</h1>
        <p className="mt-1 text-sm text-slate-500">
          Candidate and company rows explicitly shared with you or your department. Details come
          from the live Google Sheet, and updates are saved back to it.
        </p>
      </div>

      <Card className="border-slate-200 shadow-none">
        <CardHeader className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base">Shared candidates</CardTitle>
            <p className="mt-1 text-xs text-slate-500">
              Grouped by the date the row was shared, so older and newer shares stay separate.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Select value={range} onValueChange={(value) => setRange(value as ShareDateRange)}>
              <SelectTrigger className="h-9 w-[150px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {RANGE_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={sort} onValueChange={(value) => setSort(value as ShareSort)}>
              <SelectTrigger className="h-9 w-[140px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="newest">Newest first</SelectItem>
                <SelectItem value="oldest">Oldest first</SelectItem>
              </SelectContent>
            </Select>
            <Badge variant="outline">
              {visible.length} of {candidates.length} row(s)
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-6">
          {viewQ.isLoading ? (
            <div className="text-sm text-slate-500">Loading shared candidates...</div>
          ) : null}
          {viewQ.error ? (
            <div className="text-sm text-red-600">{(viewQ.error as Error).message}</div>
          ) : null}
          {!viewQ.isLoading && !viewQ.error && candidates.length === 0 ? (
            <div className="rounded-md border border-slate-200 bg-slate-50 p-4 text-sm text-slate-500">
              No candidate rows have been shared with you yet. Ask an admin to share a row with your
              department or teammate account.
            </div>
          ) : null}
          {!viewQ.isLoading && !viewQ.error && candidates.length > 0 && visible.length === 0 ? (
            <div className="rounded-md border border-slate-200 bg-slate-50 p-4 text-sm text-slate-500">
              No rows were shared in this date range. Try widening the filter.
            </div>
          ) : null}

          {groups.map((group) => (
            <div key={group.key} className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
                <div className="flex items-center gap-2 text-sm font-medium text-slate-700">
                  <CalendarDays className="h-4 w-4 text-slate-400" />
                  {group.label}
                </div>
                <span className="text-xs text-slate-500">{group.rows.length} row(s)</span>
              </div>
              {group.rows.map((candidate) => (
                <div
                  key={candidate.candidateId || `row-${candidate.rowNumber}`}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 p-4"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-slate-900">{candidate.name}</span>
                      {candidate.canEdit ? (
                        <Badge className="bg-emerald-100 text-emerald-800">Can edit</Badge>
                      ) : (
                        <Badge>View only</Badge>
                      )}
                    </div>
                    <div className="mt-1 text-xs text-slate-500">
                      {candidate.role || "Role not set"} · {candidate.companiesApplied} company
                      application(s)
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                      <span className="flex items-center gap-1">
                        <CalendarDays className="h-3 w-3" />
                        {shareTime(candidate.sharedAt) !== null
                          ? `Shared ${format(new Date(shareTime(candidate.sharedAt) as number), "dd MMM yyyy, h:mm a")}`
                          : "Share date not recorded"}
                      </span>
                      {candidate.sharedBy.length ? (
                        <span>by {candidate.sharedBy.join(", ")}</span>
                      ) : null}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1 text-xs text-slate-500">
                      <Share2 className="h-3 w-3" />
                      Shared with: {candidate.sharedWith.join(", ") || "—"}
                    </div>
                  </div>
                  <Button asChild variant="outline" size="sm">
                    <Link to="/candidates">
                      Open pipeline <ArrowRight className="h-4 w-4" />
                    </Link>
                  </Button>
                </div>
              ))}
            </div>
          ))}
        </CardContent>
      </Card>

      <Card className="border-slate-200 shadow-none">
        <CardHeader className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base">Shared companies</CardTitle>
            <p className="mt-1 text-xs text-slate-500">
              Company rows shared directly with you or your department.
            </p>
          </div>
          <Badge variant="outline">
            {visibleCompanies.length} of {companies.length} row(s)
          </Badge>
        </CardHeader>
        <CardContent className="space-y-3">
          {!viewQ.isLoading && !viewQ.error && visibleCompanies.length === 0 ? (
            <div className="rounded-md border border-slate-200 bg-slate-50 p-4 text-sm text-slate-500">
              No company rows have been shared in this date range. Ask an admin to share one from
              Company search.
            </div>
          ) : null}
          {visibleCompanies.map((company) => (
            <div
              key={company.companyId || `row-${company.rowNumber}`}
              className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 p-4"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-slate-900">{company.name}</span>
                  {company.canEdit ? (
                    <Badge className="bg-emerald-100 text-emerald-800">Can edit</Badge>
                  ) : (
                    <Badge>View only</Badge>
                  )}
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  {company.role || "Role not set"} · {company.status || "Status not set"} ·{" "}
                  {company.appliedCount} application(s)
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                  <span className="flex items-center gap-1">
                    <CalendarDays className="h-3 w-3" />
                    {shareTime(company.sharedAt) !== null
                      ? `Shared ${format(new Date(shareTime(company.sharedAt) as number), "dd MMM yyyy, h:mm a")}`
                      : "Share date not recorded"}
                  </span>
                  {company.sharedBy.length ? <span>by {company.sharedBy.join(", ")}</span> : null}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1 text-xs text-slate-500">
                  <Share2 className="h-3 w-3" />
                  Shared with: {company.sharedWith.join(", ") || "—"}
                </div>
              </div>
              <Button asChild variant="outline" size="sm">
                <Link to="/candidates">
                  Open pipeline <ArrowRight className="h-4 w-4" />
                </Link>
              </Button>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
