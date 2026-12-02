import { createFileRoute, redirect } from "@tanstack/react-router";
import { CustomersWorkspace } from "@/components/app/CustomersWorkspace";

// Student enrollments are admin-only; this route no longer uses Sheets permissions.
export const Route = createFileRoute("/_app/students")({
  beforeLoad: ({ context }) => {
    if (context.profile.role !== "admin") {
      throw redirect({ to: "/app" });
    }
  },
  component: CustomersWorkspace,
});
