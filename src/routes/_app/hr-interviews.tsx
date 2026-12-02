import { createFileRoute, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { useSessionProfile } from "@/lib/auth/session-context";
import { AdminMockInterviews } from "@/components/app/AdminMockInterviews";
import { Button } from "@/components/ui/button";
import { HrInterviewsWorkspace } from "@/components/app/HrInterviewsWorkspace";
import { canAccessHrInterviews } from "@/lib/crm-policy";

// HR, admins, and named scheduling owners (e.g. Tamanna) may use this page.
export const Route = createFileRoute("/_app/hr-interviews")({
  beforeLoad: ({ context }) => {
    if (!canAccessHrInterviews(context.profile)) {
      throw redirect({ to: "/app" });
    }
  },
  component: InterviewSourceWorkspace,
});

function InterviewSourceWorkspace(){
 const profile=useSessionProfile();
 const [legacy,setLegacy]=useState(false);
 if(profile.role!=="admin")return <HrInterviewsWorkspace/>;
 return <div className="space-y-4"><div className="flex flex-wrap gap-2"><Button variant={legacy?"outline":"default"} onClick={()=>setLegacy(false)}>MongoDB mock interviews</Button><Button variant={legacy?"default":"outline"} onClick={()=>setLegacy(true)}>Existing interview scheduling</Button></div>{legacy?<HrInterviewsWorkspace/>:<AdminMockInterviews/>}</div>;
}
