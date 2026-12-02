import { createFileRoute, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSessionProfile } from "@/lib/auth/session-context";
import { AdminMockInterviews } from "@/components/app/AdminMockInterviews";
import { Button } from "@/components/ui/button";
import { HrInterviewsWorkspace } from "@/components/app/HrInterviewsWorkspace";
import { canAccessHrInterviews } from "@/lib/crm-policy";
import { getMyMockSheetAccess } from "@/lib/backend/mock-access";

export const Route = createFileRoute("/_app/hr-interviews")({
  beforeLoad: async ({ context }) => {
    if (!canAccessHrInterviews(context.profile)) {
      const {access}=await getMyMockSheetAccess();
      if(access==="none")throw redirect({to:"/app"});
    }
  },
  component: InterviewSourceWorkspace,
});

function InterviewSourceWorkspace(){
 const profile=useSessionProfile();
 const [legacy,setLegacy]=useState(false);
 const existingAccess=canAccessHrInterviews(profile);
 const q=useQuery({queryKey:["mock-sheet-access",profile.id],queryFn:()=>getMyMockSheetAccess(),enabled:profile.role!=="admin",refetchInterval:15000,staleTime:0});
 const sheetAccess=profile.role==="admin"||(!q.error&&!!q.data&&q.data.access!=="none");
 if(!sheetAccess){
   if(q.isLoading)return <p className="text-sm text-muted-foreground">Checking spreadsheet access…</p>;
   return existingAccess?<HrInterviewsWorkspace/>:<p className="text-sm text-muted-foreground">You do not currently have access to this spreadsheet. Contact an admin.</p>;
 }
 return <div className="space-y-4">
   {existingAccess&&<div className="flex flex-wrap gap-2"><Button variant={legacy?"outline":"default"} onClick={()=>setLegacy(false)}>MongoDB mock interviews</Button><Button variant={legacy?"default":"outline"} onClick={()=>setLegacy(true)}>Existing interview scheduling</Button></div>}
   {legacy&&existingAccess?<HrInterviewsWorkspace/>:<AdminMockInterviews/>}
 </div>;
}
