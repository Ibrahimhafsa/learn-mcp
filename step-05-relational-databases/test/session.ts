import { env, exports } from "cloudflare:workers";

// Gets a REAL access token the way a client does: sign up, register an OAuth
// client, authorize with PKCE, consent, and exchange the code. The token is
// signed by the server's own keys and carries the chosen company as org_id, so
// the tests exercise the same checks a production request goes through.
const ORIGIN = "http://localhost:8787";
const REDIRECT = "http://127.0.0.1:9999/callback";

async function call(path: string, init: RequestInit & { cookie?: string } = {}) {
  const { cookie, ...rest } = init;
  const headers = new Headers(rest.headers);
  headers.set("origin", ORIGIN); // Better Auth's CSRF check wants a trusted origin
  headers.set("accept", "application/json");
  if (cookie) headers.set("cookie", cookie);
  return exports.default.fetch(`${ORIGIN}${path}`, { ...rest, headers, redirect: "manual" });
}

function postJson(path: string, body: unknown, cookie?: string) {
  return call(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    cookie,
  });
}

const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");

// What the sign-in page script does: keep only the signed query parameters.
function signedQuery(url: URL): string {
  const names = new Set(url.searchParams.getAll("ba_param"));
  const out = new URLSearchParams();
  for (const [k, v] of url.searchParams) {
    if (k === "sig" || k === "ba_param" || names.has(k)) out.append(k, v);
  }
  return out.toString();
}

export interface Account {
  email: string;
  userId: string;
  cookie: string;
}

export async function signUp(email: string, name = email.split("@")[0]): Promise<Account> {
  const res = await postJson("/api/auth/sign-up/email", { name, email, password: "correct-horse-battery" });
  if (!res.ok) throw new Error(`sign-up failed: ${res.status} ${await res.text()}`);
  const body = (await res.json()) as { user: { id: string } };
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  return { email, userId: body.user.id, cookie };
}

export async function companyOf(userId: string): Promise<string> {
  const row = await env.AUTH_DB.prepare("SELECT organizationId FROM member WHERE userId = ?")
    .bind(userId)
    .first<{ organizationId: string }>();
  return row!.organizationId;
}

export async function setRole(userId: string, orgId: string, role: "admin" | "member") {
  await env.AUTH_DB.prepare("UPDATE member SET role = ? WHERE userId = ? AND organizationId = ?")
    .bind(role, userId, orgId)
    .run();
}

// Adds an existing person to another company's member list.
export async function addMember(userId: string, orgId: string, role: "admin" | "member") {
  await env.AUTH_DB.prepare(
    "INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)",
  )
    .bind(crypto.randomUUID(), orgId, userId, role, new Date().toISOString())
    .run();
}

export async function getToken(
  account: Account,
  chooseOrgId?: string,
  scope = "openid notes:read notes:write",
): Promise<string> {
  const reg = await postJson("/api/auth/oauth2/register", {
    client_name: "Test client",
    application_type: "native", // native apps may use a loopback http redirect
    redirect_uris: [REDIRECT],
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    scope: "openid notes:read notes:write", // the client may ask for any of these
  });
  if (!reg.ok) throw new Error(`register failed: ${reg.status} ${await reg.text()}`);
  const { client_id } = (await reg.json()) as { client_id: string };

  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  const authorize = new URLSearchParams({
    client_id,
    redirect_uri: REDIRECT,
    response_type: "code",
    scope, // what THIS connection asks for
    code_challenge: challenge,
    code_challenge_method: "S256",
    state: "xyz",
    resource: `${ORIGIN}/mcp`,
  });

  // Follows the redirects the browser would, answering each page by hand.
  let res = await call(`/api/auth/oauth2/authorize?${authorize}`, { cookie: account.cookie });
  for (let step = 0; step < 6; step++) {
    const target = res.headers.get("location") ?? ((await res.clone().json().catch(() => ({}))) as { url?: string }).url;
    if (!target) throw new Error(`authorize gave no redirect: ${res.status} ${await res.text()}`);
    const url = new URL(target, ORIGIN);
    if (url.origin === new URL(REDIRECT).origin) {
      const code = url.searchParams.get("code");
      if (!code) throw new Error(`no code in ${target}`);
      const tokenRes = await call("/api/auth/oauth2/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: REDIRECT,
          client_id,
          code_verifier: verifier,
          resource: `${ORIGIN}/mcp`,
        }),
      });
      const tokens = (await tokenRes.json()) as { access_token?: string };
      if (!tokens.access_token) throw new Error(`token failed: ${JSON.stringify(tokens)}`);
      return tokens.access_token;
    }
    const oauth_query = signedQuery(url);
    if (url.pathname === "/select-company") {
      if (chooseOrgId) await postJson("/api/auth/organization/set-active", { organizationId: chooseOrgId }, account.cookie);
      res = await postJson("/api/auth/oauth2/continue", { postLogin: true, oauth_query }, account.cookie);
    } else if (url.pathname === "/consent") {
      res = await postJson("/api/auth/oauth2/consent", { accept: true, oauth_query }, account.cookie);
    } else {
      throw new Error(`unexpected page ${url.pathname}`);
    }
  }
  throw new Error("OAuth flow did not finish");
}

const tokens = new Map<string, string>();

// One cached token per email, for the files that only need "a signed-in user".
export async function tokenFor(email: string): Promise<string> {
  const cached = tokens.get(email);
  if (cached) return cached;
  const token = await getToken(await signUp(email));
  tokens.set(email, token);
  return token;
}
