import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createAuth } from "../src/auth";
import { callTool } from "./call-tool";
import { rpc } from "./rpc";
import { getToken, signUp, tokenFor } from "./session";

// Attacks on the bearer token. Each forged token below is built to be wrong in
// exactly ONE way, so a 401 can only come from that check. A baseline token that
// is right in every way must still be accepted, or the tests prove nothing.
const RESOURCE = "http://localhost:8787/mcp";
const ISSUER = "http://localhost:8787/api/auth";

async function claimsFor(email: string) {
  const account = await signUp(email);
  const org = await env.AUTH_DB.prepare("SELECT organizationId AS id FROM member WHERE userId = ?")
    .bind(account.userId)
    .first<{ id: string }>();
  return { sub: account.userId, org_id: org!.id, azp: "test-client", scope: "openid notes:read notes:write" };
}

// Signs with the server's REAL key, so only the claim under test is wrong.
async function serverSigned(
  claims: Record<string, unknown>,
  jwt: { issuer?: string; audience?: string; expirationTime?: string | number | Date } = {},
) {
  const { token } = await createAuth(env).api.signJWT({
    body: {
      payload: claims,
      overrideOptions: { jwt: { issuer: ISSUER, audience: RESOURCE, expirationTime: "10m", ...jwt } },
    },
  });
  return token;
}

const b64 = (o: unknown) =>
  btoa(typeof o === "string" ? o : JSON.stringify(o)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");

async function listTools(token: string) {
  return rpc("tools/list", {}, 1, undefined, token);
}

describe("token validation", () => {
  it("baseline: a correct token is accepted", async () => {
    const token = await serverSigned(await claimsFor("tok-base@example.com"));
    expect((await listTools(token)).status).toBe(200);
  });

  it("an expired token is refused", async () => {
    const token = await serverSigned(await claimsFor("tok-exp@example.com"), {
      expirationTime: Math.floor(Date.now() / 1000) - 3600,
    });
    expect((await listTools(token)).status).toBe(401);
  });

  it("a token for a different audience (another server) is refused", async () => {
    const token = await serverSigned(await claimsFor("tok-aud@example.com"), {
      audience: "https://some-other-server.example.com/mcp",
    });
    expect((await listTools(token)).status).toBe(401);
  });

  it("a token from a different issuer is refused", async () => {
    const token = await serverSigned(await claimsFor("tok-iss@example.com"), {
      issuer: "https://evil.example.com/api/auth",
    });
    expect((await listTools(token)).status).toBe(401);
  });

  it("a token whose payload was edited after signing is refused", async () => {
    const mine = await tokenFor("tok-edit-me@example.com");
    const other = await claimsFor("tok-edit-victim@example.com");
    const [h, , sig] = mine.split(".");
    // Same header and signature, but the payload now names someone else's company.
    const payload = JSON.parse(atob(mine.split(".")[1]!.replaceAll("-", "+").replaceAll("_", "/")));
    const forged = [h, b64({ ...payload, sub: other.sub, org_id: other.org_id }), sig].join(".");
    expect((await listTools(forged)).status).toBe(401);
  });

  it("a token signed with the attacker's own key is refused", async () => {
    const claims = await claimsFor("tok-key@example.com");
    const key = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
    const now = Math.floor(Date.now() / 1000);
    const head = b64({ alg: "ES256", typ: "JWT" });
    const body = b64({ ...claims, iss: ISSUER, aud: RESOURCE, iat: now, exp: now + 600 });
    const sig = new Uint8Array(
      await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key.privateKey, new TextEncoder().encode(`${head}.${body}`)),
    );
    const token = `${head}.${body}.${b64(String.fromCharCode(...sig))}`;
    expect((await listTools(token)).status).toBe(401);
  });

  it("an unsigned token (alg none) is refused", async () => {
    const claims = await claimsFor("tok-none@example.com");
    const now = Math.floor(Date.now() / 1000);
    const token = `${b64({ alg: "none", typ: "JWT" })}.${b64({ ...claims, iss: ISSUER, aud: RESOURCE, exp: now + 600 })}.`;
    expect((await listTools(token)).status).toBe(401);
  });

  it("a correctly signed token with no company is refused with 403", async () => {
    const { org_id: _dropped, ...noOrg } = await claimsFor("tok-noorg@example.com");
    const token = await serverSigned(noOrg);
    expect((await listTools(token)).status).toBe(403);
  });

  it("a token naming a company the user does not belong to is refused with 403", async () => {
    const mine = await claimsFor("tok-notmine@example.com");
    const theirs = await claimsFor("tok-notmine-victim@example.com");
    const token = await serverSigned({ ...mine, org_id: theirs.org_id });
    expect((await listTools(token)).status).toBe(403);
  });
});

describe("scopes limit what a connection can do", () => {
  it("a read-only connection can read but not create or delete", async () => {
    const readOnly = await getToken(await signUp("scope-ro@example.com"), undefined, "openid notes:read");
    const list = await callTool("list_notes", {}, 1, readOnly);
    expect(list.body.result.isError).not.toBe(true);
    const create = await callTool("create_note", { title: "T", body: "B" }, 2, readOnly);
    expect(create.body.result.isError).toBe(true);
    expect(create.body.result.content[0].text).toContain("notes:write");
  });

  it("a connection with no notes scope can use no notes tool or resource", async () => {
    const bare = await getToken(await signUp("scope-none@example.com"), undefined, "openid");
    for (const [name, args] of [
      ["list_notes", {}],
      ["get_note", { id: "note_000000000000" }],
      ["create_note", { title: "T", body: "B" }],
      ["delete_note", { id: "note_000000000000" }],
      ["list_company_members", {}],
    ] as const) {
      const r = await callTool(name, args, 1, bare);
      expect(r.body.result.isError, name).toBe(true);
      expect(r.body.result.content[0].text, name).toContain("403 Forbidden");
    }
    expect((await rpc("resources/list", {}, 2, undefined, bare)).body.error).toBeDefined();
  });
});

describe("pages", () => {
  it("send a nonce-bound CSP, no framing, and no caching", async () => {
    for (const path of ["/sign-in", "/select-company", "/consent"]) {
      const res = await exports.default.fetch(`http://localhost:8787${path}`);
      const csp = res.headers.get("content-security-policy") ?? "";
      const html = await res.text();
      const nonce = /script-src 'nonce-([^']+)'/.exec(csp)?.[1];
      expect(nonce, path).toBeTruthy();
      expect(html).toContain(`<script nonce="${nonce}">`);
      expect(csp).toContain("default-src 'none'");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).not.toContain("unsafe-inline");
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(html).not.toMatch(/ style="/); // inline style attributes would need unsafe-inline
    }
  });

  it("use a different nonce each time", async () => {
    const a = await exports.default.fetch("http://localhost:8787/sign-in");
    const b = await exports.default.fetch("http://localhost:8787/sign-in");
    expect(a.headers.get("content-security-policy")).not.toBe(b.headers.get("content-security-policy"));
  });
});
