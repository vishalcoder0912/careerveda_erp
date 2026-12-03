import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { toast } from "sonner";
import {
  Building2,
  CalendarDays,
  CloudUpload,
  FileSpreadsheet,
  Mail,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Share2,
  Trash2,
  Users,
} from "lucide-react";
import { useSessionProfile } from "@/lib/auth/session-context";
import { duplicateKeyCounts, normalizedEmail } from "@/lib/duplicate-email";
import {
  revokeCompanyShare,
  shareCompanyWithRecipient,
  updateSharedCompanyRow,
} from "@/lib/backend/company-sharing";
import {
  getCandidateSharingView,
  listShareRecipients,
  revokeCandidateShare,
  shareCandidateWithRecipient,
  updateSharedCandidateRow,
} from "@/lib/backend/candidate-sharing";
import {
  appendGoogleSheetRow,
  createSheetTab,
  listCandidateSourceSheets,
  readGoogleSheet,
  syncCandidatePipelineCounts,
  updateApplicationFeedbackSheet,
} from "@/lib/backend/sheets";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";

type Pipeline = Awaited<ReturnType<typeof getCandidateSharingView>>;
type Candidate = Pipeline["candidates"][number];
type Company = Pipeline["companies"][number];
type CompanyApplication = Candidate["applications"][number] & { canEdit: boolean };
type CompanyMatch = {
  id: string;
  company: Company | null;
  name: string;
  role: string;
  status: string;
  appliedCount: number;
  applications: CompanyApplication[];
};
type Recipients = Awaited<ReturnType<typeof listShareRecipients>>;
type RecipientType = "department" | "user";
type Template = "blank" | "candidates" | "companies" | "applications";

const EMPTY_CANDIDATES: Candidate[] = [];

const TEMPLATE_LABELS: Record<Template, string> = {
  blank: "Blank sheet",
  candidates: "Candidates",
  companies: "Companies",
  applications: "Applications",
};

function Stat({ label, value, hint }: { label: string; value: number | string; hint?: string }) {
  return (
    <Card className="border-slate-200 shadow-none">
      <CardHeader className="pb-2">
        <CardTitle className="text-xs font-medium text-slate-500">{label}</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="text-2xl font-semibold text-slate-950">{value}</div>
        {hint ? <div className="mt-1 text-[11px] text-slate-400">{hint}</div> : null}
      </CardContent>
    </Card>
  );
}

function Info({ icon: Icon, label, value }: { icon: typeof Mail; label: string; value: string }) {
  return (
    <div className="flex items-start gap-2 text-sm">
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
      <div className="min-w-0">
        <div className="text-[11px] uppercase tracking-wide text-slate-400">{label}</div>
        <div className="break-words text-slate-800">{value || "—"}</div>
      </div>
    </div>
  );
}

function mockTone(status: string): string {
  const value = status.toLowerCase();
  if (value === "passed") return "bg-emerald-100 text-emerald-800";
  if (value === "failed") return "bg-red-100 text-red-700";
  if (value.includes("review")) return "bg-amber-100 text-amber-800";
  return "bg-slate-100 text-slate-700";
}

function stageTone(stage: string): string {
  const value = stage.toLowerCase();
  if (value.includes("selected") || value.includes("offer"))
    return "bg-emerald-100 text-emerald-800";
  if (value.includes("round")) return "bg-blue-100 text-blue-800";
  if (value.includes("shortlist")) return "bg-violet-100 text-violet-800";
  return "bg-slate-100 text-slate-700";
}

export function CandidatesWorkspace() {
  const qc = useQueryClient();
  const profile = useSessionProfile();
  const isAdmin = profile.role === "admin";

  const tabsQ = useQuery({
    queryKey: ["candidate-source-sheets"],
    queryFn: () => listCandidateSourceSheets(),
  });
  const [candidateSheet, setCandidateSheet] = useState<string | null>(null);

  const pipelineQ = useQuery({
    queryKey: ["candidates-pipeline", candidateSheet ?? "default"],
    queryFn: () =>
      getCandidateSharingView({
        data: candidateSheet ? { sheetName: candidateSheet } : {},
      }),
    // The sheet can be edited outside this portal, so keep the view live.
    refetchOnWindowFocus: true,
    refetchInterval: 15_000,
  });
  const recipientsQ = useQuery({
    queryKey: ["candidate-share-recipients"],
    queryFn: () => listShareRecipients(),
    enabled: isAdmin,
  });

  const [search, setSearch] = useState("");
  const [companySearch, setCompanySearch] = useState("");
  const [status, setStatus] = useState("all");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [shareTarget, setShareTarget] = useState<Candidate | null>(null);
  const [editTarget, setEditTarget] = useState<Candidate | null>(null);
  const [feedbackTarget, setFeedbackTarget] = useState<CompanyApplication | null>(null);
  const [feedbackValue, setFeedbackValue] = useState("");
  const [callStatusValue, setCallStatusValue] = useState("");
  const [nextActionValue, setNextActionValue] = useState("");
  const [companyShareTarget, setCompanyShareTarget] = useState<CompanyMatch | null>(null);
  const [companyEditTarget, setCompanyEditTarget] = useState<CompanyMatch | null>(null);
  const [companyRoleValue, setCompanyRoleValue] = useState("");
  const [companyStatusValue, setCompanyStatusValue] = useState("");
  const [companyPositionsValue, setCompanyPositionsValue] = useState("");
  const [companyNotifiedValue, setCompanyNotifiedValue] = useState("");
  const [companyRecipientType, setCompanyRecipientType] = useState<RecipientType>("department");
  const [companyRecipientValue, setCompanyRecipientValue] = useState("");
  const [companyCanEdit, setCompanyCanEdit] = useState(false);
  const [companyShareCandidates, setCompanyShareCandidates] = useState(true);
  const [recipientType, setRecipientType] = useState<RecipientType>("department");
  const [recipientValue, setRecipientValue] = useState("");
  const [canEdit, setCanEdit] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [newSheetName, setNewSheetName] = useState("");
  const [newSheetTemplate, setNewSheetTemplate] = useState<Template>("applications");

  const pipeline = pipelineQ.isError ? undefined : pipelineQ.data;
  const candidates = pipeline?.candidates ?? EMPTY_CANDIDATES;
  const tabs = tabsQ.data ?? [];
  const activeSheet = candidateSheet || pipeline?.sheetNames.candidates || "";
  const duplicateEmails = useMemo(() => duplicateKeyCounts(candidates, candidate => normalizedEmail(candidate.email)), [candidates]);

  async function refreshAll() {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["candidates-pipeline"] }),
      qc.invalidateQueries({ queryKey: ["candidate-share-recipients"] }),
      qc.invalidateQueries({ queryKey: ["candidate-source-sheets"] }),
      qc.invalidateQueries({ queryKey: ["google-sheet-rows"] }),
    ]);
  }

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return candidates.filter((candidate) => {
      const matchesStatus = status === "duplicate-email"
        ? duplicateEmails.has(normalizedEmail(candidate.email))
        : status === "all" || candidate.mockStatus.toLowerCase() === status;
      const matchesQuery =
        !query ||
        [
          candidate.name,
          candidate.candidateId,
          candidate.email,
          candidate.phone,
          candidate.role,
          ...candidate.sharedWith,
          ...candidate.applications.map((app) => app.companyName),
        ].some((value) => value.toLowerCase().includes(query));
      return matchesStatus && matchesQuery;
    });
  }, [candidates, search, status, duplicateEmails]);

  const companyMatches = useMemo<CompanyMatch[]>(() => {
    const query = companySearch.trim().toLowerCase();
    if (!query || !pipeline) return [];
    const normalize = (value: string) => value.trim().toLowerCase();
    const matches = new Map<string, CompanyMatch>();

    const ensureCompany = (company: Company | null, fallbackName: string, fallbackId: string) => {
      const id =
        normalize(company?.companyId ?? "") ||
        normalize(company?.name ?? "") ||
        normalize(fallbackName) ||
        normalize(fallbackId) ||
        "unknown";
      const existing = matches.get(id);
      if (existing) return existing;
      const created: CompanyMatch = {
        id,
        company,
        name: company?.name || fallbackName || id,
        role: company?.role || "—",
        status: company?.status || "—",
        appliedCount: 0,
        applications: [],
      };
      matches.set(id, created);
      return created;
    };

    for (const candidate of candidates) {
      for (const application of candidate.applications) {
        if (!normalize(application.companyName).includes(query)) continue;
        const id = normalize(application.companyId) || normalize(application.companyName);
        const company =
          pipeline.companies.find(
            (item) =>
              normalize(item.companyId) === id ||
              normalize(item.name) === normalize(application.companyName),
          ) ?? null;
        const match = ensureCompany(company, application.companyName, id);
        const applicationKey = (app: CompanyApplication) =>
          `${normalize(app.candidateId) || normalize(app.candidateName)}::${normalize(app.companyName)}`;
        const next: CompanyApplication = {
          ...application,
          candidateName: application.candidateName || candidate.name,
          canEdit: candidate.canEdit && application.feedbackSupported,
        };
        const duplicateIndex = match.applications.findIndex(
          (app) => applicationKey(app) === applicationKey(next),
        );
        if (duplicateIndex >= 0) {
          // The same pair can appear twice when a row is duplicated or read
          // from more than one tab. Keep the entry that has feedback.
          const existing = match.applications.at(duplicateIndex);
          if (existing && !existing.callFeedback && !existing.callStatus && next.callFeedback) {
            match.applications[duplicateIndex] = {
              ...next,
              canEdit: existing.canEdit || next.canEdit,
            };
          }
          continue;
        }
        match.applications.push(next);
      }
    }

    // A company shared directly with the viewer must be searchable even when
    // none of their shared candidates has applied there.
    for (const company of pipeline.companies) {
      if (!company.isSharedWithViewer) continue;
      if (
        !normalize(company.name).includes(query) &&
        !normalize(company.companyId).includes(query)
      ) {
        continue;
      }
      ensureCompany(company, company.name, company.companyId);
    }

    return [...matches.values()]
      .map((match) => ({
        ...match,
        appliedCount: new Set(
          match.applications.map(
            (app) => normalize(app.candidateId) || normalize(app.candidateName),
          ),
        ).size,
        applications: match.applications.sort((a, b) =>
          a.candidateName.localeCompare(b.candidateName),
        ),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [candidates, companySearch, pipeline]);

  const selected = candidates.find((candidate) => candidate.rowNumber === selectedId) ?? null;

  const sync = useMutation({
    mutationFn: () =>
      syncCandidatePipelineCounts({
        data: activeSheet ? { sheetName: activeSheet } : {},
      }),
    onSuccess: async (result) => {
      toast.success(
        `Synced ${result.candidatesSynced} candidates and ${result.companiesSynced} companies to Google Sheets.`,
      );
      await refreshAll();
    },
    onError: (error) => toast.error(error.message),
  });

  const create = useMutation({
    mutationFn: () => createSheetTab({ data: { name: newSheetName, template: newSheetTemplate } }),
    onSuccess: async (result) => {
      toast.success(
        `Created tab "${result.name}"${result.headers.length ? ` with ${result.headers.length} columns` : ""}.`,
      );
      setCreateOpen(false);
      setNewSheetName("");
      await refreshAll();
    },
    onError: (error) => toast.error(error.message),
  });

  const saveFeedback = useMutation({
    mutationFn: () => {
      if (!feedbackTarget) throw new Error("No application selected");
      return updateApplicationFeedbackSheet({
        data: {
          rowNumber: feedbackTarget.rowNumber,
          sheetName: feedbackTarget.sheetName,
          callFeedback: feedbackValue,
          callStatus: callStatusValue,
          nextAction: nextActionValue,
        },
      });
    },
    onSuccess: async (result) => {
      toast.success(`Feedback saved to ${result.sheetName} row ${result.rowNumber}.`);
      setFeedbackTarget(null);
      await refreshAll();
    },
    onError: (error) => toast.error(error.message),
  });

  const share = useMutation({
    mutationFn: () => {
      if (!shareTarget) throw new Error("No candidate selected");
      return shareCandidateWithRecipient({
        data: {
          candidateId: shareTarget.candidateId,
          rowNumber: shareTarget.rowNumber,
          candidateName: shareTarget.name,
          recipientType,
          recipientValue,
          canEdit,
          sheetName: activeSheet || undefined,
        },
      });
    },
    onSuccess: async (result) => {
      toast.success(`Shared with ${result.recipient}. Sheet and sharing log updated.`);
      setShareTarget(null);
      await refreshAll();
    },
    onError: (error) => toast.error(error.message),
  });

  const revoke = useMutation({
    mutationFn: (shareId: string) =>
      revokeCandidateShare({
        data: { shareId, sheetName: activeSheet || undefined },
      }),
    onSuccess: async () => {
      toast.success("Access revoked. Sheet and sharing log updated.");
      await refreshAll();
    },
    onError: (error) => toast.error(error.message),
  });

  const shareCompany = useMutation({
    mutationFn: () => {
      if (!companyShareTarget) throw new Error("No company selected");
      return shareCompanyWithRecipient({
        data: {
          companyId: companyShareTarget.company?.companyId ?? "",
          rowNumber: companyShareTarget.company?.rowNumber,
          companyName: companyShareTarget.company?.name ?? companyShareTarget.name,
          sheetName: companyShareTarget.company?.sheetName,
          candidateSheetName: activeSheet || undefined,
          recipientType: companyRecipientType,
          recipientValue: companyRecipientValue,
          canEdit: companyCanEdit,
          shareCandidates: companyShareCandidates,
        },
      });
    },
    onSuccess: async (result) => {
      const candidateNote = result.candidatesShared
        ? ` ${result.candidatesShared} candidate row(s) shared too.`
        : "";
      toast.success(
        `Shared with ${result.recipient}. Sheet and sharing log updated.${candidateNote}`,
      );
      setCompanyShareTarget(null);
      await refreshAll();
    },
    onError: (error) => toast.error(error.message),
  });

  const revokeCompany = useMutation({
    mutationFn: (shareId: string) => revokeCompanyShare({ data: { shareId } }),
    onSuccess: async (result) => {
      const candidateNote = result.candidatesRevoked
        ? ` ${result.candidatesRevoked} linked candidate row(s) revoked too.`
        : "";
      toast.success(`Company access revoked. Sheet and sharing log updated.${candidateNote}`);
      await refreshAll();
    },
    onError: (error) => toast.error(error.message),
  });

  const saveCompany = useMutation({
    mutationFn: () => {
      if (!companyEditTarget?.company)
        throw new Error("Company row is not configured in the sheet");
      return updateSharedCompanyRow({
        data: {
          rowNumber: companyEditTarget.company.rowNumber,
          sheetName: companyEditTarget.company.sheetName,
          role: companyRoleValue,
          status: companyStatusValue,
          openPositions: companyPositionsValue,
          notified: companyNotifiedValue,
        },
      });
    },
    onSuccess: async (result) => {
      toast.success(`Company details saved to ${result.sheetName} row ${result.rowNumber}.`);
      setCompanyEditTarget(null);
      await refreshAll();
    },
    onError: (error) => toast.error(error.message),
  });

  const needsSync = candidates.some((candidate) => candidate.sheetTotalApplied.trim())
    ? candidates.filter((candidate) => candidate.sheetTotalApplied.trim() !== String(candidate.companiesApplied))
        .length
    : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-950">Candidates</h1>
          <p className="mt-1 text-sm text-slate-500">
            Candidate details and every company they applied to, joined from the live Google Sheet
            tabs.{" "}
            {isAdmin
              ? "Share candidate or company rows with departments and teammates to control who can view and edit them."
              : "Only rows shared with you are listed."}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={pipelineQ.isFetching}
            onClick={() => pipelineQ.refetch()}
          >
            <RefreshCw className={`h-4 w-4 ${pipelineQ.isFetching ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Button
            className="bg-blue-900 hover:bg-blue-800"
            disabled={!pipeline?.sheetNames.candidates}
            onClick={() => setAddOpen(true)}
          >
            <Plus className="h-4 w-4" />
            Add candidate
          </Button>
          {isAdmin ? (
            <Button variant="outline" onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" />
              New sheet tab
            </Button>
          ) : null}
          <Button
            className="bg-blue-900 hover:bg-blue-800"
            disabled={sync.isPending || !candidates.length}
            onClick={() => sync.mutate()}
          >
            <CloudUpload className="h-4 w-4" />
            {sync.isPending ? "Syncing..." : "Sync counts to sheet"}
          </Button>
        </div>
      </div>

      {pipeline ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs text-slate-500">
          <FileSpreadsheet className="h-4 w-4 text-blue-800" />
          <span className="font-medium text-slate-700">
            {pipeline.spreadsheetTitle ?? "Google spreadsheet"}
          </span>
          <span>|</span>
          <div className="flex items-center gap-2">
            <label htmlFor="candidate-source-sheet" className="font-medium text-slate-700">
              Candidates
            </label>
            <Select
              value={activeSheet || ""}
              onValueChange={(value) => {
                setCandidateSheet(value);
                setSelectedId(null);
                setShareTarget(null);
                setEditTarget(null);
                setFeedbackTarget(null);
              }}
              disabled={tabsQ.isLoading || (!tabs.length && !activeSheet)}
            >
              <SelectTrigger id="candidate-source-sheet" className="h-7 w-[170px] text-xs">
                <SelectValue placeholder="Select sheet tab" />
              </SelectTrigger>
              <SelectContent>
                {tabs.length ? (
                  tabs.map((tab) => (
                    <SelectItem key={tab.sheetId ?? tab.name} value={tab.name}>
                      {tab.name}
                    </SelectItem>
                  ))
                ) : activeSheet ? (
                  <SelectItem value={activeSheet}>{activeSheet}</SelectItem>
                ) : null}
              </SelectContent>
            </Select>
          </div>
          <span>Applications: {pipeline.sheetNames.applications}</span>
          <span>Companies: {pipeline.sheetNames.companies}</span>
          <span>Sharing log: Candidate Shares</span>
          {needsSync ? (
            <Badge className="bg-amber-100 text-amber-800">
              {needsSync} tab value(s) out of date
            </Badge>
          ) : (
            <Badge className="bg-emerald-100 text-emerald-800">Counts in sync</Badge>
          )}
        </div>
      ) : null}

      {pipelineQ.isLoading ? (
        <div className="text-sm text-slate-500">Loading candidate pipeline...</div>
      ) : null}
      {pipelineQ.error ? (
        <div className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {(pipelineQ.error as Error).message}
        </div>
      ) : null}

      {pipeline ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Stat label="Candidates" value={pipeline.stats.totalCandidates} />
            <Stat label="Applications" value={pipeline.stats.totalApplications} />
            <Stat label="Offers" value={pipeline.stats.offers} />
            <Stat label="Pending follow-ups" value={pipeline.stats.pendingFollowUps} />
          </div>

          <Card className="border-slate-200 shadow-none">
            <CardHeader>
              <CardTitle className="text-base">Company search</CardTitle>
              <p className="text-xs text-slate-500">
                Type a company name to see how many candidates applied and the feedback recorded for
                each application.
              </p>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="relative max-w-md">
                <Building2 className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
                <Input
                  aria-label="Search company"
                  className="pl-8"
                  placeholder="Search company name..."
                  value={companySearch}
                  onChange={(event) => setCompanySearch(event.target.value)}
                />
              </div>
              {companySearch.trim() ? (
                companyMatches.length === 0 ? (
                  <p className="text-sm text-slate-500">No applications found for that company.</p>
                ) : (
                  <div className="space-y-3">
                    {companyMatches.map((company) => (
                      <div key={company.id} className="rounded-md border border-slate-200">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-slate-900">{company.name}</span>
                            {company.role !== "—" ? (
                              <Badge variant="outline">{company.role}</Badge>
                            ) : null}
                            {company.status !== "—" ? (
                              <Badge variant="outline">{company.status}</Badge>
                            ) : null}
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            {company.company?.sharedWith.length ? (
                              <Badge variant="outline" className="border-blue-200 text-blue-800">
                                Shared: {company.company.sharedWith.join(", ")}
                              </Badge>
                            ) : null}
                            <span className="text-sm text-slate-600">
                              <span className="font-semibold text-slate-950">
                                {company.appliedCount}
                              </span>{" "}
                              candidate(s) applied
                            </span>
                            {company.company && (isAdmin || company.company.canEdit) ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                title="Edit company details in Google Sheets"
                                onClick={() => {
                                  setCompanyEditTarget(company);
                                  setCompanyRoleValue(company.company?.role ?? "");
                                  setCompanyStatusValue(company.company?.status ?? "");
                                  setCompanyPositionsValue(company.company?.openPositions ?? "");
                                  setCompanyNotifiedValue(company.company?.notified ?? "");
                                }}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                                Details
                              </Button>
                            ) : null}
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setSearch(company.name)}
                            >
                              Show candidates
                            </Button>
                            {isAdmin && company.company ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                title="Share company details"
                                onClick={() => {
                                  setCompanyShareTarget(company);
                                  setCompanyRecipientType("department");
                                  setCompanyRecipientValue("");
                                  setCompanyCanEdit(false);
                                  setCompanyShareCandidates(true);
                                }}
                              >
                                <Share2 className="h-3.5 w-3.5" />
                                Share
                              </Button>
                            ) : null}
                          </div>
                        </div>
                        {company.company?.shares.length ? (
                          <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-3 py-2 text-xs text-slate-600">
                            <span className="font-medium">Access:</span>
                            {company.company.shares.map((share) => (
                              <span
                                key={share.id}
                                className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5"
                              >
                                {share.recipientLabel} · {share.canEdit ? "can edit" : "view"}
                                {isAdmin ? (
                                  <button
                                    type="button"
                                    title="Revoke access"
                                    className="text-slate-400 hover:text-red-600"
                                    onClick={() => revokeCompany.mutate(share.id)}
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </button>
                                ) : null}
                              </span>
                            ))}
                          </div>
                        ) : null}
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Candidate</TableHead>
                              <TableHead>Stage</TableHead>
                              <TableHead>Call status</TableHead>
                              <TableHead>Feedback</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {company.applications.map((app) => (
                              <TableRow key={`${app.sheetName}-${app.rowNumber}`}>
                                <TableCell className="font-medium">
                                  {app.candidateName || "Unknown candidate"}
                                </TableCell>
                                <TableCell>{app.stage || "—"}</TableCell>
                                <TableCell>{app.callStatus || "—"}</TableCell>
                                <TableCell className="max-w-md">
                                  <div className="flex items-start justify-between gap-2">
                                    <span className="whitespace-pre-wrap text-slate-600">
                                      {app.callFeedback || app.nextAction || "No feedback recorded"}
                                    </span>
                                    {app.canEdit ? (
                                      <Button
                                        variant="ghost"
                                        size="sm"
                                        className="shrink-0 px-2"
                                        title="Edit feedback in Google Sheets"
                                        onClick={() => {
                                          setFeedbackTarget(app);
                                          setFeedbackValue(app.callFeedback);
                                          setCallStatusValue(app.callStatus);
                                          setNextActionValue(app.nextAction);
                                        }}
                                      >
                                        <Pencil className="h-3.5 w-3.5" />
                                      </Button>
                                    ) : null}
                                  </div>
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    ))}
                  </div>
                )
              ) : null}
            </CardContent>
          </Card>

          <Card className="border-slate-200 shadow-none">
            <CardHeader className="flex flex-wrap items-center justify-between gap-3">
              <CardTitle className="text-base">Candidate pipeline</CardTitle>
              <div className="flex w-full flex-wrap gap-2 sm:w-auto">
                <div className="relative min-w-[220px] flex-1">
                  <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
                  <Input
                    className="pl-8"
                    placeholder="Search name, role, company, teammate..."
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                </div>
                <Select value={status} onValueChange={setStatus}>
                  <SelectTrigger className="w-[160px]">
                    <SelectValue placeholder="Mock status" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All statuses</SelectItem>
                    {isAdmin && <SelectItem value="duplicate-email">Duplicate emails ({duplicateEmails.size})</SelectItem>}
                    <SelectItem value="passed">Passed</SelectItem>
                    <SelectItem value="needs review">Needs Review</SelectItem>
                    <SelectItem value="pending">Pending</SelectItem>
                    <SelectItem value="failed">Failed</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </CardHeader>
            <CardContent>
              {filtered.length === 0 ? (
                <div className="text-sm text-slate-500">
                  {isAdmin
                    ? "No candidates match this filter."
                    : "No candidates have been shared with you yet."}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Candidate</TableHead>
                        <TableHead>Role</TableHead>
                        <TableHead>Mock</TableHead>
                        <TableHead>Companies applied</TableHead>
                        <TableHead>Offers</TableHead>
                        <TableHead>Reschedules</TableHead>
                        <TableHead>Shared with</TableHead>
                        <TableHead />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filtered.map((candidate) => (
                        <TableRow
                          key={candidate.rowNumber}
                          className="cursor-pointer hover:bg-slate-50"
                          onClick={() => setSelectedId(candidate.rowNumber)}
                        >
                          <TableCell>
                            <div className="font-medium text-slate-900">{candidate.name}</div>
                            {isAdmin && duplicateEmails.has(normalizedEmail(candidate.email)) && <Badge variant="outline" className="border-amber-300 text-amber-800">Duplicate email</Badge>}
                          </TableCell>
                          <TableCell className="text-sm text-slate-700">
                            {candidate.role || "—"}
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-medium text-slate-800">
                                {candidate.mockScore || "—"}
                              </span>
                              <Badge className={mockTone(candidate.mockStatus)}>
                                {candidate.mockStatus || "Not set"}
                              </Badge>
                            </div>
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-2">
                              <Badge className="bg-blue-100 text-blue-800">
                                {candidate.companiesApplied}
                              </Badge>
                              <span
                                className="max-w-[190px] truncate text-xs text-slate-500"
                                title={candidate.applications
                                  .map((app) => app.companyName)
                                  .join(", ")}
                              >
                                {candidate.applications.map((app) => app.companyName).join(", ") ||
                                  "No applications"}
                              </span>
                            </div>
                          </TableCell>
                          <TableCell>{candidate.offers}</TableCell>
                          <TableCell>{candidate.reschedules}</TableCell>
                          <TableCell>
                            {candidate.sharedWith.length ? (
                              <div className="flex max-w-[220px] flex-wrap gap-1">
                                {candidate.sharedWith.map((label) => (
                                  <Badge key={label} variant="outline" className="text-[10px]">
                                    {label}
                                  </Badge>
                                ))}
                              </div>
                            ) : (
                              <span className="text-xs text-slate-400">Not shared</span>
                            )}
                          </TableCell>
                          <TableCell>
                            <div className="flex flex-wrap justify-end gap-1">
                              {isAdmin ? (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    setRecipientType("department");
                                    setRecipientValue("");
                                    setCanEdit(false);
                                    setShareTarget(candidate);
                                  }}
                                >
                                  <Share2 className="h-4 w-4" />
                                  Share
                                </Button>
                              ) : null}
                              {candidate.canEdit ? (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    setEditTarget(candidate);
                                  }}
                                >
                                  <Pencil className="h-4 w-4" />
                                  Edit
                                </Button>
                              ) : null}
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  setSelectedId(candidate.rowNumber);
                                }}
                              >
                                Details
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      ) : null}

      <CandidateDialog
        candidate={selected}
        isAdmin={isAdmin}
        revokePending={revoke.isPending}
        onClose={() => setSelectedId(null)}
        onShare={(candidate) => {
          setRecipientType("department");
          setRecipientValue("");
          setCanEdit(false);
          setShareTarget(candidate);
        }}
        onEdit={(candidate) => setEditTarget(candidate)}
        onRevoke={(shareId) => revoke.mutate(shareId)}
      />

      <ShareCandidateDialog
        candidate={shareTarget}
        recipients={recipientsQ.data}
        open={Boolean(shareTarget)}
        onOpenChange={(open) => {
          if (!open) setShareTarget(null);
        }}
        recipientType={recipientType}
        recipientValue={recipientValue}
        canEdit={canEdit}
        onRecipientTypeChange={(type) => {
          setRecipientType(type);
          setRecipientValue("");
        }}
        onRecipientValueChange={setRecipientValue}
        onCanEditChange={setCanEdit}
        pending={share.isPending}
        onSubmit={() => share.mutate()}
      />

      <AddCandidateDialog
        sheetName={activeSheet}
        open={addOpen}
        onOpenChange={setAddOpen}
        onCreated={refreshAll}
      />

      <EditCandidateRowDialog
        candidate={editTarget}
        sheetName={activeSheet}
        open={Boolean(editTarget)}
        onOpenChange={(open) => {
          if (!open) setEditTarget(null);
        }}
      />

      <CreateSheetDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        name={newSheetName}
        onNameChange={setNewSheetName}
        template={newSheetTemplate}
        onTemplateChange={setNewSheetTemplate}
        pending={create.isPending}
        onCreate={() => create.mutate()}
      />

      <EditFeedbackDialog
        open={Boolean(feedbackTarget)}
        onOpenChange={(open) => {
          if (!open) setFeedbackTarget(null);
        }}
        candidateName={feedbackTarget?.candidateName ?? ""}
        companyName={feedbackTarget?.companyName ?? ""}
        sheetName={feedbackTarget?.sheetName ?? ""}
        rowNumber={feedbackTarget?.rowNumber ?? 0}
        callFeedback={feedbackValue}
        onCallFeedbackChange={setFeedbackValue}
        callStatus={callStatusValue}
        onCallStatusChange={setCallStatusValue}
        nextAction={nextActionValue}
        onNextActionChange={setNextActionValue}
        pending={saveFeedback.isPending}
        onSubmit={() => saveFeedback.mutate()}
      />

      <ShareCompanyDialog
        company={companyShareTarget}
        recipients={recipientsQ.data}
        open={Boolean(companyShareTarget)}
        onOpenChange={(open) => {
          if (!open) setCompanyShareTarget(null);
        }}
        recipientType={companyRecipientType}
        recipientValue={companyRecipientValue}
        canEdit={companyCanEdit}
        shareCandidates={companyShareCandidates}
        onRecipientTypeChange={(type) => {
          setCompanyRecipientType(type);
          setCompanyRecipientValue("");
        }}
        onRecipientValueChange={setCompanyRecipientValue}
        onCanEditChange={setCompanyCanEdit}
        onShareCandidatesChange={setCompanyShareCandidates}
        pending={shareCompany.isPending}
        onSubmit={() => shareCompany.mutate()}
      />

      <EditCompanyDialog
        company={companyEditTarget}
        open={Boolean(companyEditTarget)}
        onOpenChange={(open) => {
          if (!open) setCompanyEditTarget(null);
        }}
        role={companyRoleValue}
        onRoleChange={setCompanyRoleValue}
        status={companyStatusValue}
        onStatusChange={setCompanyStatusValue}
        openPositions={companyPositionsValue}
        onOpenPositionsChange={setCompanyPositionsValue}
        pending={saveCompany.isPending}
        onSubmit={() => saveCompany.mutate()}
      />
    </div>
  );
}

function EditFeedbackDialog({
  open,
  onOpenChange,
  candidateName,
  companyName,
  sheetName,
  rowNumber,
  callFeedback,
  onCallFeedbackChange,
  callStatus,
  onCallStatusChange,
  nextAction,
  onNextActionChange,
  pending,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  candidateName: string;
  companyName: string;
  sheetName: string;
  rowNumber: number;
  callFeedback: string;
  onCallFeedbackChange: (value: string) => void;
  callStatus: string;
  onCallStatusChange: (value: string) => void;
  nextAction: string;
  onNextActionChange: (value: string) => void;
  pending: boolean;
  onSubmit: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Edit application feedback</DialogTitle>
          <DialogDescription>
            {candidateName} · {companyName} · Saved to {sheetName} row {rowNumber}.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="feedback-call-status">Call status</Label>
            <Input
              id="feedback-call-status"
              value={callStatus}
              maxLength={200}
              placeholder="Connected / No Answer / ..."
              onChange={(event) => onCallStatusChange(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="feedback-text">Feedback</Label>
            <Textarea
              id="feedback-text"
              value={callFeedback}
              maxLength={3000}
              rows={5}
              placeholder="Add or correct the feedback recorded for this application..."
              onChange={(event) => onCallFeedbackChange(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="feedback-next-action">Next action</Label>
            <Input
              id="feedback-next-action"
              value={nextAction}
              maxLength={1000}
              placeholder="Optional follow-up action"
              onChange={(event) => onNextActionChange(event.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button className="bg-blue-900 hover:bg-blue-800" disabled={pending} onClick={onSubmit}>
            {pending ? "Saving..." : "Save to sheet"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ShareCompanyDialog({
  company,
  recipients,
  open,
  onOpenChange,
  recipientType,
  recipientValue,
  canEdit,
  shareCandidates,
  onRecipientTypeChange,
  onRecipientValueChange,
  onCanEditChange,
  onShareCandidatesChange,
  pending,
  onSubmit,
}: {
  company: CompanyMatch | null;
  recipients: Recipients | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  recipientType: RecipientType;
  recipientValue: string;
  canEdit: boolean;
  shareCandidates: boolean;
  onRecipientTypeChange: (type: RecipientType) => void;
  onRecipientValueChange: (value: string) => void;
  onCanEditChange: (value: boolean) => void;
  onShareCandidatesChange: (value: boolean) => void;
  pending: boolean;
  onSubmit: () => void;
}) {
  const options =
    recipientType === "department"
      ? (recipients?.departments ?? []).map((value) => ({ value, label: value }))
      : (recipients?.users ?? []).map((user) => ({
          value: user.id,
          label: `${user.fullName} · ${user.department ?? "No department"} · ${user.email}`,
        }));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Share company details</DialogTitle>
          <DialogDescription>
            {company?.name ?? ""} · Access is stored in MongoDB and written back to the company row
            plus the Company Shares log tab. Candidate rows for everyone who applied here can be
            shared at the same time.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label>Share with</Label>
            <Select
              value={recipientType}
              onValueChange={(value) => onRecipientTypeChange(value as RecipientType)}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="department">Department</SelectItem>
                <SelectItem value="user">Individual teammate</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>{recipientType === "department" ? "Department" : "Teammate"}</Label>
            <Select value={recipientValue} onValueChange={onRecipientValueChange}>
              <SelectTrigger>
                <SelectValue
                  placeholder={
                    recipientType === "department" ? "Choose a department" : "Choose a teammate"
                  }
                />
              </SelectTrigger>
              <SelectContent>
                {options.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <label className="flex items-start gap-3 rounded-md border border-slate-200 p-3 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 rounded border-slate-300"
              checked={canEdit}
              onChange={(event) => onCanEditChange(event.target.checked)}
            />
            <span>
              <span className="font-medium text-slate-900">Allow row updates</span>
              <span className="block text-xs text-slate-500">
                Teammates can save changes to this company row in Google Sheets.
              </span>
            </span>
          </label>
          <label className="flex items-start gap-3 rounded-md border border-slate-200 p-3 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 rounded border-slate-300"
              checked={shareCandidates}
              onChange={(event) => onShareCandidatesChange(event.target.checked)}
            />
            <span>
              <span className="font-medium text-slate-900">
                Also share candidates who applied here
              </span>
              <span className="block text-xs text-slate-500">
                Their candidate rows appear in Shared With Me, with the same access level.
              </span>
            </span>
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            className="bg-blue-900 hover:bg-blue-800"
            disabled={!recipientValue || pending}
            onClick={onSubmit}
          >
            {pending ? "Sharing..." : "Share company"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EditCompanyDialog({
  company,
  open,
  onOpenChange,
  role,
  onRoleChange,
  status,
  onStatusChange,
  openPositions,
  onOpenPositionsChange,
  pending,
  onSubmit,
}: {
  company: CompanyMatch | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  role: string;
  onRoleChange: (value: string) => void;
  status: string;
  onStatusChange: (value: string) => void;
  openPositions: string;
  onOpenPositionsChange: (value: string) => void;
  pending: boolean;
  onSubmit: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Edit company details</DialogTitle>
          <DialogDescription>
            {company?.name ?? ""} · Saved to {company?.company?.sheetName ?? "the company tab"} row{" "}
            {company?.company?.rowNumber ?? "—"}.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="company-role">Role</Label>
            <Input
              id="company-role"
              value={role}
              maxLength={500}
              onChange={(event) => onRoleChange(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="company-status">Company status</Label>
            <Input
              id="company-status"
              value={status}
              maxLength={200}
              onChange={(event) => onStatusChange(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="company-positions">Open positions</Label>
            <Input
              id="company-positions"
              value={openPositions}
              maxLength={200}
              onChange={(event) => onOpenPositionsChange(event.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button className="bg-blue-900 hover:bg-blue-800" disabled={pending} onClick={onSubmit}>
            {pending ? "Saving..." : "Save to sheet"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CandidateDialog({
  candidate,
  isAdmin,
  revokePending,
  onClose,
  onShare,
  onEdit,
  onRevoke,
}: {
  candidate: Candidate | null;
  isAdmin: boolean;
  revokePending: boolean;
  onClose: () => void;
  onShare: (candidate: Candidate) => void;
  onEdit: (candidate: Candidate) => void;
  onRevoke: (shareId: string) => void;
}) {
  return (
    <Dialog
      open={Boolean(candidate)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto">
        {candidate ? (
          <>
            <DialogHeader>
              <DialogTitle className="flex flex-wrap items-center gap-2">
                {candidate.name}
                <Badge className={mockTone(candidate.mockStatus)}>
                  {candidate.mockStatus || "Not set"}
                </Badge>
              </DialogTitle>
              <DialogDescription>
                {candidate.role || "Role not set"} · Applied to {candidate.companiesApplied} company
                {candidate.companiesApplied === 1 ? "" : "ies"}
              </DialogDescription>
            </DialogHeader>

            <div className="flex flex-wrap gap-2">
              {isAdmin ? (
                <Button size="sm" variant="outline" onClick={() => onShare(candidate)}>
                  <Share2 className="h-4 w-4" /> Share row
                </Button>
              ) : null}
              {candidate.canEdit ? (
                <Button size="sm" variant="outline" onClick={() => onEdit(candidate)}>
                  <Pencil className="h-4 w-4" /> Edit row
                </Button>
              ) : null}
            </div>

            <div className="grid gap-4 rounded-md border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2 lg:grid-cols-4">
              <Info icon={Mail} label="Email" value={candidate.email} />
              <Info icon={Phone} label="Phone" value={candidate.phone} />
              <Info icon={CalendarDays} label="Mock date" value={candidate.mockDate} />
              <Info icon={Building2} label="Mock interviewer" value={candidate.mockInterviewer} />
            </div>

            <div className="grid gap-3 sm:grid-cols-4">
              <div className="rounded-md border border-slate-200 p-3">
                <div className="text-xs text-slate-500">Mock score</div>
                <div className="mt-1 text-lg font-semibold text-slate-950">
                  {candidate.mockScore || "—"}
                </div>
              </div>
              <div className="rounded-md border border-slate-200 p-3">
                <div className="text-xs text-slate-500">Companies applied</div>
                <div className="mt-1 text-lg font-semibold text-blue-800">
                  {candidate.companiesApplied}
                </div>
              </div>
              <div className="rounded-md border border-slate-200 p-3">
                <div className="text-xs text-slate-500">Offers</div>
                <div className="mt-1 text-lg font-semibold text-emerald-700">
                  {candidate.offers}
                </div>
              </div>
              <div className="rounded-md border border-slate-200 p-3">
                <div className="text-xs text-slate-500">Reschedules</div>
                <div className="mt-1 text-lg font-semibold text-amber-700">
                  {candidate.reschedules}
                </div>
              </div>
            </div>

            {candidate.mockFeedback ? (
              <div className="rounded-md border border-slate-200 p-3 text-sm text-slate-700">
                <div className="text-xs font-medium uppercase tracking-wide text-slate-400">
                  Mock feedback
                </div>
                <div className="mt-1">{candidate.mockFeedback}</div>
              </div>
            ) : null}

            <div className="space-y-2 rounded-md border border-slate-200 p-3">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-blue-800" />
                <h3 className="text-sm font-semibold text-slate-900">Shared with</h3>
                <Badge variant="outline">{candidate.shares.length} permission(s)</Badge>
              </div>
              {candidate.shares.length === 0 ? (
                <div className="text-sm text-slate-500">This row has not been shared yet.</div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {candidate.shares.map((share) => (
                    <div
                      key={share.id}
                      className="flex flex-col gap-1 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-slate-800">{share.recipientLabel}</span>
                        <Badge variant="outline" className="text-[10px]">
                          {share.recipientType === "department" ? "Department" : "Teammate"}
                        </Badge>
                        {share.canEdit ? (
                          <Badge className="bg-emerald-100 text-emerald-800 text-[10px]">
                            Can edit
                          </Badge>
                        ) : (
                          <Badge className="text-[10px]">View only</Badge>
                        )}
                        {isAdmin ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-5 px-1 text-red-600"
                            disabled={revokePending}
                            onClick={() => onRevoke(share.id)}
                          >
                            <Trash2 className="h-3 w-3" />
                          </Button>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-slate-500">
                        <span className="flex items-center gap-1">
                          <CalendarDays className="h-3 w-3" />
                          Shared {format(new Date(share.createdAt), "dd MMM yyyy, h:mm a")}
                        </span>
                        {share.grantedByName ? <span>by {share.grantedByName}</span> : null}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">Applied companies</h3>
                <Badge variant="outline">{candidate.applications.length} application(s)</Badge>
              </div>
              {candidate.applications.length === 0 ? (
                <div className="rounded-md border border-slate-200 p-4 text-sm text-slate-500">
                  No interview applications found for this candidate.
                </div>
              ) : (
                <div className="overflow-x-auto rounded-md border border-slate-200">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Company</TableHead>
                        <TableHead>Stage</TableHead>
                        <TableHead>Applied</TableHead>
                        <TableHead>Interview</TableHead>
                        <TableHead>Reschedules</TableHead>
                        <TableHead>Call / email</TableHead>
                        <TableHead>Next action</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {candidate.applications.map((app) => (
                        <TableRow key={`${app.sheetName}-${app.rowNumber}`}>
                          <TableCell>
                            <div className="font-medium text-slate-900">
                              {app.companyName || "Unknown company"}
                            </div>
                          </TableCell>
                          <TableCell>
                            <Badge className={stageTone(app.stage)}>{app.stage || "—"}</Badge>
                          </TableCell>
                          <TableCell className="text-xs text-slate-600">
                            {app.appliedDate || "—"}
                          </TableCell>
                          <TableCell className="text-xs text-slate-600">
                            {app.interviewDate || "—"}
                          </TableCell>
                          <TableCell>{app.rescheduleCount}</TableCell>
                          <TableCell>
                            <div className="text-xs text-slate-700">{app.callStatus || "—"}</div>
                            <div className="text-xs text-slate-500">
                              Email: {app.emailSent || "—"}
                            </div>
                            <div className="text-xs text-slate-500">Sync: {app.syncStatus}</div>
                          </TableCell>
                          <TableCell className="max-w-[220px] text-xs text-slate-600">
                            {app.nextAction || app.callFeedback || "—"}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </div>

            <div className="text-xs text-slate-500">
              Sheet value for Total Applied:{" "}
              <span className="font-medium text-slate-700">
                {candidate.sheetTotalApplied || "—"}
              </span>
              {" · "}Computed from applications:{" "}
              <span className="font-medium text-blue-800">{candidate.companiesApplied}</span>
            </div>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function ShareCandidateDialog({
  candidate,
  recipients,
  open,
  onOpenChange,
  recipientType,
  recipientValue,
  canEdit,
  onRecipientTypeChange,
  onRecipientValueChange,
  onCanEditChange,
  pending,
  onSubmit,
}: {
  candidate: Candidate | null;
  recipients: Recipients | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  recipientType: RecipientType;
  recipientValue: string;
  canEdit: boolean;
  onRecipientTypeChange: (type: RecipientType) => void;
  onRecipientValueChange: (value: string) => void;
  onCanEditChange: (value: boolean) => void;
  pending: boolean;
  onSubmit: () => void;
}) {
  const options =
    recipientType === "department"
      ? (recipients?.departments ?? []).map((value) => ({ value, label: value }))
      : (recipients?.users ?? []).map((user) => ({
          value: user.id,
          label: `${user.fullName} · ${user.department ?? "No department"} · ${user.email}`,
        }));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Share candidate row</DialogTitle>
          <DialogDescription>
            {candidate ? candidate.name : ""} · Access is stored in MongoDB and written back to the
            candidate row plus the Candidate Shares log tab.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label>Share with</Label>
            <Select
              value={recipientType}
              onValueChange={(value) => onRecipientTypeChange(value as RecipientType)}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="department">Department</SelectItem>
                <SelectItem value="user">Individual teammate</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>{recipientType === "department" ? "Department" : "Teammate"}</Label>
            <Select value={recipientValue} onValueChange={onRecipientValueChange}>
              <SelectTrigger>
                <SelectValue
                  placeholder={
                    recipientType === "department" ? "Choose a department" : "Choose a teammate"
                  }
                />
              </SelectTrigger>
              <SelectContent>
                {options.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <label className="flex items-start gap-3 rounded-md border border-slate-200 p-3 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 rounded border-slate-300"
              checked={canEdit}
              onChange={(event) => onCanEditChange(event.target.checked)}
            />
            <span>
              <span className="font-medium text-slate-900">Allow row updates</span>
              <span className="block text-xs text-slate-500">
                Teammates can save changes to this candidate row in Google Sheets.
              </span>
            </span>
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            className="bg-blue-900 hover:bg-blue-800"
            disabled={!recipientValue || pending}
            onClick={onSubmit}
          >
            {pending ? "Sharing..." : "Share row"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AddCandidateDialog({
  sheetName,
  open,
  onOpenChange,
  onCreated,
}: {
  sheetName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: () => Promise<void>;
}) {
  const headerQ = useQuery({
    queryKey: ["candidate-add-headers", sheetName],
    queryFn: () => readGoogleSheet({ data: { limit: 1, sheetName } }),
    enabled: open && Boolean(sheetName),
  });
  const headers = useMemo(() => headerQ.data?.headers ?? [], [headerQ.data]);
  const [values, setValues] = useState<string[]>([]);

  useEffect(() => {
    if (!headers.length) return;
    setValues(
      headers.map((header) => {
        const key = header.trim().toLowerCase();
        if (key === "mock status") return "Pending";
        return "";
      }),
    );
  }, [headers]);

  const add = useMutation({
    mutationFn: () => {
      if (!sheetName) throw new Error("Candidate tab is not configured");
      if (values.filter((value) => value.trim()).length < 2) {
        throw new Error("Enter the name and at least one other field");
      }
      return appendGoogleSheetRow({
        data: { sheetName, values: headers.map((_, index) => values[index] ?? "") },
      });
    },
    onSuccess: async (result) => {
      toast.success(`Candidate added at ${result.updatedRange ?? "Google Sheets"}.`);
      onOpenChange(false);
      await onCreated();
    },
    onError: (error) => toast.error(error.message),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add candidate</DialogTitle>
          <DialogDescription>
            A new row is appended to the candidate tab ({sheetName || "not configured"}). The list
            refreshes automatically after saving. An email already present in this candidate tab cannot be added again.
          </DialogDescription>
        </DialogHeader>
        {headerQ.isLoading ? (
          <div className="text-sm text-slate-500">Loading candidate columns...</div>
        ) : null}
        {!headerQ.isLoading && headers.length === 0 ? (
          <div className="text-sm text-red-600">Could not read the candidate tab columns.</div>
        ) : null}
        {headers.length ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {headers.map((header, index) => (
              <div className="space-y-2" key={`${header}-${index}`}>
                <Label htmlFor={`add-candidate-cell-${index}`}>
                  {header || `Column ${index + 1}`}
                </Label>
                <Input
                  id={`add-candidate-cell-${index}`}
                  value={values[index] ?? ""}
                  onChange={(event) => {
                    const next = [...values];
                    while (next.length <= index) next.push("");
                    next[index] = event.target.value;
                    setValues(next);
                  }}
                  placeholder={`Value for ${header || `column ${index + 1}`}`}
                />
              </div>
            ))}
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            className="bg-blue-900 hover:bg-blue-800"
            disabled={add.isPending || headers.length === 0}
            onClick={() => add.mutate()}
          >
            {add.isPending ? "Adding..." : "Add candidate"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EditCandidateRowDialog({
  candidate,
  sheetName,
  open,
  onOpenChange,
}: {
  candidate: Candidate | null;
  sheetName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const qc = useQueryClient();
  const rowQ = useQuery({
    queryKey: ["candidate-edit-row", candidate?.rowNumber, sheetName],
    queryFn: () => readGoogleSheet({ data: { limit: 500, sheetName } }),
    enabled: open && Boolean(candidate && sheetName),
  });
  const headers = useMemo(() => rowQ.data?.headers ?? [], [rowQ.data]);
  const row = useMemo(() => {
    if (!candidate) return null;
    return rowQ.data?.rows.find((item) => item.rowNumber === candidate.rowNumber) ?? null;
  }, [candidate, rowQ.data]);
  const [values, setValues] = useState<string[]>([]);

  useEffect(() => {
    if (row) setValues([...row.values]);
  }, [row]);

  const update = useMutation({
    mutationFn: () => {
      if (!row) throw new Error("Candidate row not found");
      return updateSharedCandidateRow({
        data: {
          rowNumber: row.rowNumber,
          sheetName,
          values: headers.map((_, index) => values[index] ?? ""),
        },
      });
    },
    onSuccess: async (result) => {
      toast.success(`Row updated at ${result.updatedRange ?? "Google Sheets"}.`);
      onOpenChange(false);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["candidates-pipeline"] }),
        qc.invalidateQueries({ queryKey: ["google-sheet-rows"] }),
      ]);
    },
    onError: (error) => toast.error(error.message),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit candidate row</DialogTitle>
          <DialogDescription>
            {candidate?.name} · Changes are saved directly to the candidate tab.
          </DialogDescription>
        </DialogHeader>
        {rowQ.isLoading ? <div className="text-sm text-slate-500">Loading row...</div> : null}
        {!rowQ.isLoading && !row ? (
          <div className="text-sm text-red-600">Candidate row was not found in the sheet.</div>
        ) : null}
        {row ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {headers.map((header, index) => (
              <div className="space-y-2" key={`${header}-${index}`}>
                <Label htmlFor={`candidate-cell-${index}`}>{header || `Column ${index + 1}`}</Label>
                <Input
                  id={`candidate-cell-${index}`}
                  value={values[index] ?? ""}
                  onChange={(event) => {
                    const next = [...values];
                    while (next.length <= index) next.push("");
                    next[index] = event.target.value;
                    setValues(next);
                  }}
                />
              </div>
            ))}
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            className="bg-blue-900 hover:bg-blue-800"
            disabled={!row || update.isPending}
            onClick={() => update.mutate()}
          >
            {update.isPending ? "Saving..." : "Save row"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CreateSheetDialog({
  open,
  onOpenChange,
  name,
  onNameChange,
  template,
  onTemplateChange,
  pending,
  onCreate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  name: string;
  onNameChange: (value: string) => void;
  template: Template;
  onTemplateChange: (value: Template) => void;
  pending: boolean;
  onCreate: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Create a new sheet tab</DialogTitle>
          <DialogDescription>
            Adds a tab to the connected spreadsheet. Pick a template to write the header row
            automatically.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="new-sheet-name">Tab name</Label>
            <Input
              id="new-sheet-name"
              placeholder="e.g. Follow-ups Q4"
              value={name}
              onChange={(event) => onNameChange(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="new-sheet-template">Template</Label>
            <Select value={template} onValueChange={(value) => onTemplateChange(value as Template)}>
              <SelectTrigger id="new-sheet-template">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(TEMPLATE_LABELS) as Template[]).map((key) => (
                  <SelectItem key={key} value={key}>
                    {TEMPLATE_LABELS[key]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            className="bg-blue-900 hover:bg-blue-800"
            disabled={!name.trim() || pending}
            onClick={onCreate}
          >
            {pending ? "Creating..." : "Create tab"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
