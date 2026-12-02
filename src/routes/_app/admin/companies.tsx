import { createFileRoute } from "@tanstack/react-router";
import { CompanyApplications } from "@/components/app/CompanyApplications";

// The parent /admin route and all company APIs enforce admin access.
export const Route = createFileRoute("/_app/admin/companies")({
 component: CompanyApplications,
});
