import { createMiddleware } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";

/**
 * OWASP API Security / ASVS helpers shared by every server function.
 *
 * These wrap TanStack Start middleware so each `createServerFn` can declare its
 * own protection (auth, admin, login throttle, mutation CSRF) without relying
 * on client-side route guards. The browser is treated as untrusted: every
 * permission check runs again on the server for every request.
 */

export type AppErrorOptions = {
  cause?: unknown;
};

/** An error whose message is safe to return to the browser. */
export class AppError extends Error {
  readonly status: number;
  readonly expose: boolean;

  constructor(message: string, status = 400, options: AppErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "AppError";
    this.status = status;
    this.expose = true;
  }
}

const STATUS_BY_MESSAGE: Array<[RegExp, number]> = [
  [/^unauthorized\b/i, 401],
  [/^(forbidden|admin access required)/i, 403],
  [/not found|was not found|could not be found/i, 404],
  [/too many|rate limit|try again in/i, 429],
];

/**
 * Map an internal error to a response the client is allowed to see.
 * Unknown errors are logged server-side and collapsed to a generic message so
 * stack traces, SQL, and internal details never leak (OWASP A05).
 */
export function toPublicError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof Error) {
    for (const [pattern, status] of STATUS_BY_MESSAGE) {
      if (pattern.test(error.message)) {
        return new AppError(error.message, status, { cause: error });
      }
    }
    if (error instanceof z.ZodError) {
      const first = error.issues[0];
      return new AppError(first?.message || "Invalid request", 400, { cause: error });
    }
  }
  // Log full detail on the server for diagnosis; never forward it.
  console.error("[server-fn]", error);
  return new AppError("Request failed. Please try again.", 500, { cause: error });
}

/**
 * Wrap a server-fn handler so unexpected failures become safe AppErrors.
 * TanStack Start serializes thrown errors; keeping them in the AppError shape
 * prevents accidental leakage while preserving 4xx semantics.
 */
export function withSecurity<TArgs extends unknown[], TResult>(
  fn: (...args: TArgs) => Promise<TResult>,
): (...args: TArgs) => Promise<TResult> {
  return async (...args: TArgs) => {
    try {
      assertProductionSafeConfig();
      return await fn(...args);
    } catch (error) {
      throw toPublicError(error);
    }
  };
}

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Reject state-changing requests that are not same-origin. Combined with the
 * SameSite cookie and the framework CSRF middleware this closes cross-site
 * request forgery (OWASP A01 Broken Access Control).
 */
export const requireSameOrigin = createMiddleware({ type: "function" }).server(
  async ({ next }) => {
    assertSameOrigin(getRequest());
    return next();
  },
);

export function assertSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return; // Non-browser clients (curl, server-to-server) have no Origin.
  const expected = new URL(request.url).origin;
  const allowed = new Set([expected]);
  const base = process.env["APP_BASE_URL"];
  if (base) {
    try {
      allowed.add(new URL(base).origin);
    } catch {
      /* ignore malformed base URL */
    }
  }

  if (!allowed.has(origin)) {
    throw new AppError("Cross-origin request rejected", 403);
  }
}

/**
 * Security response headers for every response (OWASP A05). A CSP is added for
 * HTML documents; TanStack Start injects request-specific inline hydration
 * scripts, so CSP must allow those alongside same-origin bundles.
 */
export const securityHeaders = createMiddleware().server(async ({ next }) => {
  const result = await next();
  const response = result instanceof Response ? result : (result as { response?: Response }).response;
  return applySecurityHeaders(response ?? new Response(JSON.stringify(result), { headers: { "content-type": "application/json" } }));
});

export function applySecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  const set = (name: string, value: string) => {
    if (!headers.has(name)) headers.set(name, value);
  };
  set("Cache-Control", "private, no-store");
  set("X-Content-Type-Options", "nosniff");
  set("Referrer-Policy", "strict-origin-when-cross-origin");
  set("X-Frame-Options", "DENY");
  set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  set("Cross-Origin-Opener-Policy", "same-origin");
  set("Cross-Origin-Resource-Policy", "same-origin");

  const contentType = headers.get("content-type") || "";
  if (contentType.includes("text/html")) {
    set(
      "Content-Security-Policy",
      [
        "default-src 'self'",
        "base-uri 'self'",
        "object-src 'none'",
        "frame-ancestors 'none'",
        "form-action 'self'",
        "img-src 'self' data: blob: https:",
        "font-src 'self' data: https:",
        "style-src 'self' 'unsafe-inline' https:",
        // TanStack Start hydrates with inline scripts; keep them allowed but
        // forbid remote script hosts.
        "script-src 'self' 'unsafe-inline'",
        "connect-src 'self' https: wss:",
      ].join("; "),
    );
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * A tiny in-process rate limiter. It is deliberately simple: enough to stop
 * brute-force and accidental hammering on a single instance. For multi-instance
 * deployments, back it with Redis / the DB.
 */
export function createRateLimiter({
  limit,
  windowMs,
}: {
  limit: number;
  windowMs: number;
}) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return {
    check(key: string) {
      const now = Date.now();
      const current = hits.get(key);
      if (!current || current.resetAt <= now) {
        hits.set(key, { count: 1, resetAt: now + windowMs });
        return { ok: true, remaining: limit - 1, resetAt: now + windowMs };
      }
      if (current.count >= limit) {
        return { ok: false, remaining: 0, resetAt: current.resetAt };
      }
      current.count += 1;
      return { ok: true, remaining: limit - current.count, resetAt: current.resetAt };
    },
  };
}

export function getClientIp(request: Request): string {
  // Prefer a platform-provided, trusted header. `x-forwarded-for` is spoofable
  // unless your edge overwrites it; use it only as a last resort.
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]?.trim() || "unknown";
  return request.headers.get("x-real-ip") || "unknown";
}

export function assertMutatingRequest(request: Request) {
  if (MUTATING_METHODS.has(request.method.toUpperCase())) {
    assertSameOrigin(request);
  }
}

/** True when the deployment is running in production. */
export function isProduction(): boolean {
  if (process.env["VERCEL"] === "1") return true;
  const env = process.env["NODE_ENV"]?.toLowerCase();
  if (env === "production") return true;
  if (env === "test" || env === "development") return false;
  // Without NODE_ENV, treat an https base URL or a platform flag as production.
  return (
    (process.env["APP_BASE_URL"] ?? "").startsWith("https://") ||
    process.env["VERCEL"] === "1" ||
    process.env["RENDER"] === "true"
  );
}

export function assertProductionSafeConfig() {
  if (!isProduction()) return;
  const demo = process.env["DEMO_MODE"];
  if (demo === "1" || demo?.toLowerCase() === "true") {
    throw new AppError("DEMO_MODE must be disabled in production", 500);
  }
  const secret = process.env["AUTH_SECRET"];
  if (!secret || secret.length < 32) {
    throw new AppError("AUTH_SECRET must be at least 32 characters in production", 500);
  }
}


type RateEntry = { count: number; resetAt: number };

declare global {
  // eslint-disable-next-line no-var
  var __loginRateState: Map<string, RateEntry> | undefined;
}

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 10;

function loginRateState(): Map<string, RateEntry> {
  globalThis.__loginRateState ??= new Map<string, RateEntry>();
  const state = globalThis.__loginRateState;
  // Opportunistic cleanup keeps the map bounded without a timer.
  if (state.size > 5000) {
    const now = Date.now();
    for (const [key, entry] of state) {
      if (entry.resetAt <= now) state.delete(key);
    }
  }
  return state;
}

function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || request.headers.get("x-real-ip")?.trim() || "unknown";
}

/**
 * Throttle login attempts per client. Returns the number of seconds to wait,
 * or 0 when the attempt is allowed. A successful login clears the counter.
 */
export function checkLoginRateLimit(request: Request): number {
  const state = loginRateState();
  const key = clientIp(request);
  const now = Date.now();
  const entry = state.get(key);
  if (!entry || entry.resetAt <= now) {
    state.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
    return 0;
  }
  entry.count += 1;
  if (entry.count > LOGIN_MAX_ATTEMPTS) {
    return Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
  }
  return 0;
}

export function clearLoginRateLimit(request: Request) {
  loginRateState().delete(clientIp(request));
}

/** Higher-level guard used by the login server function. */
export function assertLoginRateLimit(request: Request) {
  const retryAfter = checkLoginRateLimit(request);
  if (retryAfter > 0) {
    throw new AppError(`Too many login attempts. Try again in ${retryAfter}s`, 429);
  }
}


/** Reject oversized request bodies before they are parsed (OWASP A04/A08). */
const MAX_BODY_BYTES = 256 * 1024;

export function assertBodySize(request: Request) {
  const length = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(length) && length > MAX_BODY_BYTES) {
    throw new AppError("Request body too large", 413);
  }
}


/** Tabs that belong to the app and must never be renamed or edited by users. */
export const PROTECTED_SHEET_TABS = ["Candidate Shares", "Company Shares"] as const;

const UNSAFE_SHEET_NAME = /[\\/?*[\]:]/;

export const sheetNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine((value) => !UNSAFE_SHEET_NAME.test(value), {
    message: "Sheet name cannot contain \\ / ? * [ ] :",
  });

export const optionalSheetNameSchema = sheetNameSchema.optional();

export function assertEditableSheetName(name: string) {
  const value = name.trim();
  if (!value) throw new AppError("A sheet tab is required");
  if (PROTECTED_SHEET_TABS.some((tab) => tab.toLowerCase() === value.toLowerCase())) {
    throw new AppError("That tab is managed by the portal and cannot be edited", 403);
  }
}

export type SafeSheetReader = (name: string) => Promise<string[]>;

/**
 * Build a validator that only allows tabs that exist in the spreadsheet. Any
 * other name is rejected before a Google API call is made.
 */
export function sheetNameGuard(readTabs: () => Promise<string[]>) {
  let cache: { tabs: string[]; expiresAt: number } | null = null;
  return async (name?: string | null) => {
    const value = name?.trim();
    if (!value) return;
    const now = Date.now();
    if (!cache || cache.expiresAt <= now) {
      cache = { tabs: await readTabs(), expiresAt: now + 5_000 };
    }
    const match = cache.tabs.find((tab) => tab.toLowerCase() === value.toLowerCase());
    if (!match) throw new AppError("That sheet tab was not found", 404);
    return match;
  };
}

export function toSafeErrorResponse(error:unknown):Response {
  const safe=toPublicError(error);
  return Response.json({error:safe.message},{status:safe.status});
}
