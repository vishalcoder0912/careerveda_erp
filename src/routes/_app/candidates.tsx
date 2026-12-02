import { createFileRoute, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSessionProfile } from "@/lib/auth/session-context";
import { AdminMockInterviews } from "@/components/app/AdminMockInterviews";
import { Button } from "@/components/ui/button";
import { CompanyApplications } from "@/components/app/CompanyApplications";
import { CandidatesWorkspace } from "@/components/app/CandidatesWorkspace";
import { getMyMockSheetAccess } from "@/lib/backend/mock-access";

export const Route = createFileRoute("/_app/candidates")({
  beforeLoad: async ({ context }) => {
    if (context.profile.role !== "admin" && !context.profile.navPermissions.candidates) {
      const {access}=await getMyMockSheetAccess();
      if(access==="none")throw redirect({to:"/app"});
    }
  },
  component: CandidateSourceWorkspace,
});

function CandidateSourceWorkspace() {
  const profile=useSessionProfile();
  const [legacy,setLegacy]=useState(false);
  const [companyMode,setCompanyMode]=useState(false);
  const existingAccess=profile.role==="admin"||profile.navPermissions.candidates;
  const q=useQuery({queryKey:["mock-sheet-access",profile.id],queryFn:()=>getMyMockSheetAccess(),enabled:profile.role!=="admin",refetchInterval:15000,staleTime:0});
  const sheetAccess=profile.role==="admin"||(!q.error&&!!q.data&&q.data.access!=="none");
  if(!sheetAccess){
    if(q.isLoading)return <p className="text-sm text-muted-foreground">Checking spreadsheet access…</p>;
    return existingAccess?<CandidatesWorkspace/>:<p className="text-sm text-muted-foreground">You do not currently have access to this spreadsheet. Contact an admin.</p>;
  }
  return <div className="min-w-0 max-w-full space-y-4">
    <div><h1 className="text-2xl font-semibold">Candidates</h1><p className="text-sm text-slate-500">Manage candidate profiles, interview assignments and application sharing.</p></div>
    {existingAccess&&<div className="flex flex-wrap gap-2">
      <Button variant={legacy||companyMode?"outline":"default"} onClick={()=>{setLegacy(false);setCompanyMode(false);}}>MongoDB candidates</Button>
      {profile.role==="admin"&&<Button variant={companyMode?"default":"outline"} onClick={()=>{setCompanyMode(true);setLegacy(false);}}>Company applications (MongoDB)</Button>}
      <Button variant={legacy&&!companyMode?"default":"outline"} onClick={()=>{setLegacy(true);setCompanyMode(false);}}>Company / application sharing (Google Sheets)</Button>
    </div>}
    {companyMode&&profile.role==="admin"?<CompanyApplications/>:legacy&&existingAccess?<CandidatesWorkspace/>:<AdminMockInterviews mode="candidates"/>}
  </div>;
}
