import { createFileRoute, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { useSessionProfile } from "@/lib/auth/session-context";
import { AdminMockInterviews } from "@/components/app/AdminMockInterviews";
import { Button } from "@/components/ui/button";
import { CandidatesWorkspace } from "@/components/app/CandidatesWorkspace";

// Shared Sheets-backed candidate pipeline. Members need explicit access.
export const Route = createFileRoute("/_app/candidates")({
  beforeLoad: ({ context }) => {
    if (context.profile.role !== "admin" && !context.profile.navPermissions.candidates) {
      throw redirect({ to: "/app" });
    }
  },
  component: CandidateSourceWorkspace,
});

function CandidateSourceWorkspace() {
  const profile=useSessionProfile();
  const [legacy,setLegacy]=useState(false);
  if(profile.role!=="admin")return <CandidatesWorkspace/>;
  return <div className="space-y-4">
    <div><h1 className="text-2xl font-semibold">Candidates</h1><p className="text-sm text-slate-500">Manage imported mock interview candidates in MongoDB. Existing company and application sharing remains available in the legacy workspace.</p></div>
    <div className="flex flex-wrap gap-2">
      <Button variant={legacy?"outline":"default"} onClick={()=>setLegacy(false)}>MongoDB candidates</Button>
      <Button variant={legacy?"default":"outline"} onClick={()=>setLegacy(true)}>Company / application sharing (Google Sheets)</Button>
    </div>
    {legacy?<CandidatesWorkspace/>:<AdminMockInterviews/>}
  </div>;
}
