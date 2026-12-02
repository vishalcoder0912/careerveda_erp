import { createFileRoute } from "@tanstack/react-router";
import { SharedWithMe } from "@/components/app/SharedWithMe";

// Parent workspace requires an authenticated member. Legacy sharing permissions
// are checked inside the component; candidate shares use server-side row grants.
export const Route = createFileRoute("/_app/app/shared")({
  component: SharedWithMe,
});
