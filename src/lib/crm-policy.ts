export function canAssignTasks(profile: { role: string; department: string | null }) {
  return (
    profile.role === "admin" || profile.department === "Backend" || profile.department === "HR"
  );
}

/** People outside the HR department who own the HR interview schedule. */
export const HR_INTERVIEW_ALLOWED_EMAILS = ["tamanna@gmail.com"] as const;

export function canAccessHrInterviews(profile: {
  role: string;
  department: string | null;
  email: string;
}): boolean {
  const email = profile.email.trim().toLowerCase();
  return (
    profile.role === "admin" ||
    profile.department === "HR" ||
    HR_INTERVIEW_ALLOWED_EMAILS.some((allowed) => allowed.toLowerCase() === email)
  );
}

/** Department-specific CRM presentation; record permissions remain separate. */
export function candidateActivityScope(profile:{role:string;department:string|null}){
  if(profile.role==="admin")return {calling:true,interviews:true};
  if(profile.department==="Backend")return {calling:true,interviews:false};
  if(profile.department==="HR")return {calling:false,interviews:true};
  return {calling:true,interviews:true};
}
