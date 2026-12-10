import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { callTool } from "./call-tool";
import { rpc } from "./rpc";
import { addMember, companyOf, getToken, setRole, signUp } from "./session";

// Who may do what. Every request here carries a REAL access token from the OAuth
// flow, so the checks are the same ones a deployed server makes.

describe("/mcp needs a token", () => {
  it("no token: 401 with discovery info in WWW-Authenticate", async () => {
    const res = await exports.default.fetch("http://localhost:8787/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    expect(res.status).toBe(401);
    const challenge = res.headers.get("www-authenticate") ?? "";
    expect(challenge).toMatch(/^Bearer/);
    expect(challenge).toContain("resource_metadata=");
    expect(challenge).toContain("/.well-known/oauth-protected-resource");
  });

  it("a garbage token: 401", async () => {
    const r = await rpc("tools/list", {}, 1, undefined, "not.a.token");
    expect(r.status).toBe(401);
  });

  it("the discovery document the challenge points to exists", async () => {
    const res = await exports.default.fetch("http://localhost:8787/.well-known/oauth-protected-resource/mcp");
    expect(res.status).toBe(200);
    const doc = (await res.json()) as { resource: string; authorization_servers: string[] };
    expect(doc.resource).toBe("http://localhost:8787/mcp");
    expect(doc.authorization_servers.length).toBeGreaterThan(0);
  });
});

describe("list_company_members is admin-only", () => {
  it("an admin sees everyone in their company", async () => {
    const admin = await signUp("boss@example.com", "Boss");
    const adminToken = await getToken(admin);
    const orgId = await companyOf(admin.userId);
    const worker = await signUp("worker@example.com", "Worker");
    await addMember(worker.userId, orgId, "member");

    const r = await callTool("list_company_members", {}, 1, adminToken);
    expect(r.body.result.isError, JSON.stringify(r.body)).not.toBe(true);
    const members = r.body.result.structuredContent.members as { email: string; role: string }[];
    expect(members.map((m) => `${m.email}:${m.role}`).sort()).toEqual([
      "boss@example.com:admin",
      "worker@example.com:member",
    ]);
  });

  it("a member is refused with a 403-style error", async () => {
    const admin = await signUp("boss2@example.com");
    const orgId = await companyOf(admin.userId);
    const member = await signUp("member2@example.com");
    await addMember(member.userId, orgId, "member");
    const memberToken = await getToken(member, orgId);

    const r = await callTool("list_company_members", {}, 1, memberToken);
    expect(r.body.result.isError).toBe(true);
    expect(r.body.result.content[0].text).toContain("403 Forbidden");
    expect(r.body.result.structuredContent).toBeUndefined();
  });

  it("a demoted admin is refused on the very next call, with the same token", async () => {
    const admin = await signUp("fallen@example.com");
    const token = await getToken(admin);
    const orgId = await companyOf(admin.userId);

    const before = await callTool("list_company_members", {}, 1, token);
    expect(before.body.result.isError).not.toBe(true);

    await setRole(admin.userId, orgId, "member"); // demoted, token unchanged

    const after = await callTool("list_company_members", {}, 2, token);
    expect(after.body.result.isError).toBe(true);
    expect(after.body.result.content[0].text).toContain("403 Forbidden");
  });

  it("a removed member is refused entirely", async () => {
    const admin = await signUp("leaver@example.com");
    const token = await getToken(admin);
    const { env } = await import("cloudflare:workers");
    await env.AUTH_DB.prepare("DELETE FROM member WHERE userId = ?").bind(admin.userId).run();
    const r = await rpc("tools/list", {}, 1, undefined, token);
    expect(r.status).toBe(403);
  });
});
