import { createMiddleware, createServerFn } from "@tanstack/react-start";
import { getCookie, setCookie } from "@tanstack/react-start/server";
import bcrypt from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import type { ObjectId } from "mongodb";
import { z } from "zod";
import {
  normalizeNavPermissions,
  type AppRole,
  type Department,
  type NavPermissions,
} from "@/lib/domain";
import { getCollection, newObjectId, parseObjectId } from "./mongo";
import {
  AppError,
  assertProductionSafeConfig,
  isProduction,
  withSecurity,
} from "./security";

const COOKIE_NAME = "session";
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 8;

export type SessionUser = {
  id: string;
  email: string;
  fullName: string;
  department: Department | null;
  role: AppRole;
  active: boolean;
  navPermissions: NavPermissions;
  demo?: boolean;
};

export type UserDoc = {
  _id: ObjectId;
  email: string;
  passwordHash: string;
  fullName: string;
  department: Department | null;
  role: AppRole;
  active: boolean;
  navPermissions?: Partial<NavPermissions>;
  createdAt: Date;
  updatedAt: Date;
};

function secret() {
  const v = process.env["AUTH_SECRET"];
  if (!v || v.length < (isProduction()?32:16)) throw new Error("Missing or weak AUTH_SECRET");
  return new TextEncoder().encode(v);
}

// Demo mode is only for local previews: every request is treated as the first
// active admin, so the whole app (including server functions) works without a
// password. Never enable it on a deployed/public instance.
function demoModeEnabled() {
  if (isProduction()) return false;
  const value = process.env["DEMO_MODE"];
  return value === "1" || value?.toLowerCase() === "true";
}

function toSessionUser(doc: UserDoc): SessionUser {
  return {
    id: String(doc._id),
    email: doc.email,
    fullName: doc.fullName,
    department: doc.department ?? null,
    role: doc.role,
    active: doc.active !== false,
    navPermissions: normalizeNavPermissions(doc.navPermissions),
    ...(demoModeEnabled() ? { demo: true } : {}),
  };
}

async function sign(userId: string) {
  const sid = crypto.randomUUID();
  const sessions = await getCollection<{sid:string;userId:string;expiresAt:Date}>("auth_sessions");
  await sessions.createIndex({expiresAt:1},{expireAfterSeconds:0});
  await sessions.createIndex({sid:1},{unique:true});
  await sessions.insertOne({sid,userId,expiresAt:new Date(Date.now()+SESSION_MAX_AGE_SECONDS*1000)});
  return new SignJWT({ sub: userId }).setJti(sid)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setIssuer("simple-system")
    .setAudience("simple-system")
    .setExpirationTime("8h")
    .sign(secret());
}

async function userIdFromCookie(revoke = false) {
  const token = getCookie(COOKIE_NAME);
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret(), {
      issuer: "simple-system",
      audience: "simple-system",
      algorithms: ["HS256"],
    });
    if(typeof payload.sub !== "string" || typeof payload.jti !== "string") return null;
    const sessions = await getCollection<{sid:string;userId:string;expiresAt:Date}>("auth_sessions");
    const filter={sid:payload.jti,userId:payload.sub,expiresAt:{$gt:new Date()}};
    if(revoke){await sessions.deleteOne(filter);return null;}
    return (await sessions.findOne(filter)) ? payload.sub : null;
  } catch {
    return null;
  }
}

export async function getUserById(id: string) {
  const oid = await parseObjectId(id);
  if (!oid) return null;
  const users = await getCollection<UserDoc>("users");
  return users.findOne({ _id: oid });
}

/** Recipients need this page permission to open rows explicitly shared with them. */
export async function grantSharedPageAccess(
  recipientType: "user" | "department",
  recipientValue: string,
) {
  const users = await getCollection<UserDoc>("users");
  const update = { $set: { "navPermissions.shared": true, updatedAt: new Date() } };
  if (recipientType === "department") {
    await users.updateMany({ department: recipientValue, active: { $ne: false } }, update);
    return;
  }
  const oid = await parseObjectId(recipientValue);
  if (oid) await users.updateOne({ _id: oid, active: { $ne: false } }, update);
}

async function restoreSharedPageAccess(user: UserDoc) {
  if (user.navPermissions?.shared === true) return user;
  const recipientMatch = [
    { recipientType: "user", recipientValue: String(user._id) },
    ...(user.department
      ? [{ recipientType: "department", recipientValue: user.department }]
      : []),
  ];
  const [candidateShares, companyShares] = await Promise.all([
    getCollection<{ active?: boolean; recipientType?: string; recipientValue?: string }>(
      "candidate_shares",
    ),
    getCollection<{ active?: boolean; recipientType?: string; recipientValue?: string }>(
      "company_shares",
    ),
  ]);
  const [candidateShare, companyShare] = await Promise.all([
    candidateShares.findOne({ active: true, $or: recipientMatch }),
    companyShares.findOne({ active: true, $or: recipientMatch }),
  ]);
  if (!candidateShare && !companyShare) return user;

  await grantSharedPageAccess("user", String(user._id));
  return { ...user, navPermissions: { ...user.navPermissions, shared: true } };
}

async function getDemoUser() {
  const users = await getCollection<UserDoc>("users");
  let user = await users.findOne({ role: "admin", active: { $ne: false } });
  if (!user) {
    await seedDefaultUsers();
    user = await users.findOne({ role: "admin", active: { $ne: false } });
  }
  if (!user) throw new Error("No active admin user available for demo mode");
  return user;
}

let legacyDepartmentMigration: Promise<void> | null = null;

function migrateLegacyDepartments() {
  legacyDepartmentMigration ??= (async () => {
    const users = await getCollection<{ department?: string | null }>("users");
    await users.updateMany(
      { department: "Backend Developer" },
      { $set: { department: "Backend" } },
    );
  })().catch((error) => {
    legacyDepartmentMigration = null;
    console.error("Failed to migrate legacy department names", error);
  });
  return legacyDepartmentMigration;
}

async function currentUser() {
  assertProductionSafeConfig();
  await migrateLegacyDepartments();
  if (demoModeEnabled()) return getDemoUser();
  const userId = await userIdFromCookie();
  if (!userId) return null;
  const user = await getUserById(userId);
  return user ? restoreSharedPageAccess(user) : null;
}

export const requireAuth = createMiddleware({ type: "function" }).server(async ({ next }) => {
  const user = await currentUser();
  if (!user || user.active === false) throw new AppError("Unauthorized", 401);
  return next({ context: { userId: String(user._id), user: toSessionUser(user) } });
});

export const getSessionProfile = createServerFn({ method: "GET" }).handler(
  withSecurity(async () => {
    const user = await currentUser();
    if (!user || user.active === false) return null;
    return toSessionUser(user);
  }),
);

const loginSchema = z.object({
  email: z.string().email().max(200),
  password: z.string().min(1).max(200),
});

function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: "strict",
    secure: isProduction() || (process.env["APP_BASE_URL"] || "").startsWith("https://"),
    path: "/",
  } as const;
}

export const loginFn = createServerFn({ method: "POST" })
  .validator(loginSchema)
  .handler(
    withSecurity(
      async ({ data, request }: { data: z.infer<typeof loginSchema>; request: Request }) => {
        await distributedLoginLimit(request,data.email);
        if (!isProduction()) await seedDefaultUsers();
        const users = await getCollection<UserDoc>("users");
        const email = data.email.trim().toLowerCase();
        const user = await users.findOne({ email });
        // Always run a hash comparison so response time does not reveal whether
        // the account exists (OWASP A07 user enumeration).
        const hash = user?.passwordHash ?? DUMMY_PASSWORD_HASH;
        const ok = await bcrypt.compare(data.password, hash);
        if (!user || user.active === false || !ok) {
          throw new AppError("Invalid login credentials", 401);
        }

        const token = await sign(String(user._id));
        setCookie(COOKIE_NAME, token, { ...cookieOptions(), maxAge: SESSION_MAX_AGE_SECONDS });
        return { ok: true, user: toSessionUser(user) };
      },
    ),
  );

// A valid bcrypt hash of a random string, used to keep failed logins slow and
// indistinguishable from a wrong password on an existing account.
const DUMMY_PASSWORD_HASH = bcrypt.hashSync(
  "not-a-real-password-" + Math.random().toString(36).slice(2),
  10,
);

export const logoutFn = createServerFn({ method: "POST" }).handler(
  withSecurity(async () => {
    await userIdFromCookie(true);
    setCookie(COOKIE_NAME, "", { ...cookieOptions(), maxAge: 0 });
    return { ok: true };
  }),
);

export async function requireSessionProfile(context: { user?: SessionUser | { id: string }; userId?: string }) {
  if (context.user && "email" in context.user) return context.user as SessionUser;
  const id = context.userId ?? ("id" in (context.user ?? {}) ? (context.user as { id: string }).id : undefined);
  if (!id) throw new AppError("Unauthorized", 401);
  const user = await getUserById(id);
  if (!user || user.active === false) throw new AppError("Unauthorized", 401);
  return toSessionUser(user);
}

export async function seedDefaultUsers() {
  await migrateLegacyDepartments();
  const users = await getCollection<UserDoc>("users");
  const count = await users.countDocuments();
  if (count > 0) return;
  const now = new Date();
  const mk = async (
    email: string,
    password: string,
    role: AppRole,
    fullName: string,
    department: Department | null,
  ) => ({
    _id: await newObjectId(),
    email,
    passwordHash: await bcrypt.hash(password, 10),
    fullName,
    department,
    role,
    active: true,
    createdAt: now,
    updatedAt: now,
  });
  await users.insertMany([
    await mk("admin@simplesystem.local", "Admin@12345", "admin", "Super Admin", null),
    await mk("member@simplesystem.local", "Member@12345", "member", "Team Member", "Developer"),
  ]);
}

async function distributedLoginLimit(request:Request,email:string) {
 const now=Date.now(), windowMs=15*60*1000, bucket=Math.floor(now/windowMs);
 const ip=(request.headers.get("x-vercel-forwarded-for")??request.headers.get("x-real-ip")??"unknown").slice(0,128);
 const col=await getCollection<{_id:string;count:number;expiresAt:Date}>("login_rate_limits");
 await col.createIndex({expiresAt:1},{expireAfterSeconds:0});
 for(const [key,max] of [["account:"+email.trim().toLowerCase(),10],["ip:"+ip,60]] as const){
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(key));
  const id=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("")+":"+bucket;
  const result=await col.findOneAndUpdate({_id:id},{$inc:{count:1},$setOnInsert:{expiresAt:new Date((bucket+1)*windowMs)}},{upsert:true,returnDocument:"after"});
  if(!result||result.count>max) throw new AppError("Too many login attempts. Try again later",429);
 }
}
