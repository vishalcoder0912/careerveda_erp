import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { createIsomorphicFn } from "@tanstack/react-start";
import { routeTree } from "./routeTree.gen";

// Follow the framework CSP fixture: the router owns the nonce from creation,
// rather than retrieving it through request middleware AsyncLocalStorage.
// The framework restores the nonce from its csp-nonce meta tag on hydration.
const getSSROptions = createIsomorphicFn().server(() => {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return { nonce: btoa(String.fromCharCode(...bytes)) };
});

export const getRouter = () => {
  const queryClient = new QueryClient();
  const ssr = getSSROptions();
  return createRouter({
    routeTree,
    context: { queryClient },
    ...(ssr ? { ssr } : {}),
    scrollRestoration: true,
    defaultPreloadStaleTime: 0,
  });
};
