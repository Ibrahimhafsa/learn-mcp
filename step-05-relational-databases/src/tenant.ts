import type { AuthInfo } from "@modelcontextprotocol/server";

// Who is calling, for one request. Built from the VERIFIED token plus a fresh
// database lookup, never from anything the model or client typed. Tools and
// resources receive this object and cannot ask for a different company.
export type Role = "admin" | "member";

export interface Principal {
  userId: string;
  orgId: string;
  role: Role;
  // What the person allowed this connection to do (the token's `scope`).
  scopes: string[];
}

// The verified token claims we rely on. `sub` is the user, `org_id` the company
// chosen when the person connected (see customAccessTokenClaims in auth.ts).
export interface TokenClaims {
  sub?: unknown;
  org_id?: unknown;
  scope?: unknown;
}

export type TenantResult =
  | { ok: true; principal: Principal }
  | { ok: false; reason: "bad_token" | "not_a_member" };

// The role is looked up on EVERY request, not copied from the token, so removing
// someone or demoting an admin takes effect on their very next call.
export async function resolveTenant(db: D1Database, claims: TokenClaims): Promise<TenantResult> {
  if (typeof claims.sub !== "string" || typeof claims.org_id !== "string") {
    return { ok: false, reason: "bad_token" };
  }
  const row = await db
    .prepare("SELECT role FROM member WHERE userId = ? AND organizationId = ?")
    .bind(claims.sub, claims.org_id)
    .first<{ role: string }>();
  if (!row) return { ok: false, reason: "not_a_member" };
  // Better Auth stores several roles comma-separated; this bootcamp has two.
  const role: Role = row.role.split(",").includes("admin") ? "admin" : "member";
  const scopes = typeof claims.scope === "string" ? claims.scope.split(" ").filter(Boolean) : [];
  return { ok: true, principal: { userId: claims.sub, orgId: claims.org_id, role, scopes } };
}

export function principalToAuthInfo(token: string, clientId: string, p: Principal): AuthInfo {
  return { token, clientId, scopes: [], extra: { ...p } };
}

export function principalFrom(authInfo: AuthInfo | undefined): Principal | undefined {
  const e = authInfo?.extra;
  if (!e || typeof e.userId !== "string" || typeof e.orgId !== "string") return undefined;
  const scopes = Array.isArray(e.scopes) ? e.scopes.filter((x): x is string => typeof x === "string") : [];
  return { userId: e.userId, orgId: e.orgId, role: e.role === "admin" ? "admin" : "member", scopes };
}

// Every KV key starts with the company and user, built here and nowhere else,
// so one person's notes can never be addressed with another's prefix.
export function noteKeyPrefix(p: Principal): string {
  return `org:${p.orgId}:user:${p.userId}:note:`;
}
