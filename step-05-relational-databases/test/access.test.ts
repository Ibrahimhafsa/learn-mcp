import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { callTool } from "./call-tool";
import { rpc } from "./rpc";
import { addMember, companyOf, getToken, setRole, signUp, tokenFor } from "./session";

// Who may do what. Every request here carries a REAL access token from the OAuth
// flow, so the checks are the same ones a deployed server makes.

async function createNote(token: string, title: string) {
  const r = await callTool("create_note", { title, body: `Secret of ${title}` }, 1, token);
  expect(r.body.result.isError, JSON.stringify(r.body)).not.toBe(true);
  return r.body.result.structuredContent.id as string;
}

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

describe("notes belong to one person", () => {
  it("a user sees and reads their own note", async () => {
    const token = await tokenFor("owner@example.com");
    const id = await createNote(token, "Mine");
    const got = await callTool("get_note", { id }, 2, token);
    expect(got.body.result.structuredContent.title).toBe("Mine");
    const list = await callTool("list_notes", {}, 3, token);
    expect(list.body.result.structuredContent.notes.map((n: { id: string }) => n.id)).toContain(id);
  });

  it("a colleague in the SAME company cannot read, list or delete it", async () => {
    const owner = await signUp("same-owner@example.com");
    const ownerToken = await getToken(owner);
    const id = await createNote(ownerToken, "Private to owner");

    // The colleague joins the owner's company, and connects choosing it.
    const colleague = await signUp("same-colleague@example.com");
    const orgId = await companyOf(owner.userId);
    await addMember(colleague.userId, orgId, "member");
    const colleagueToken = await getToken(colleague, orgId);

    const read = await callTool("get_note", { id }, 1, colleagueToken);
    expect(read.body.result.isError).toBe(true);
    expect(JSON.stringify(read.body)).not.toContain("Secret of");

    const list = await callTool("list_notes", {}, 2, colleagueToken);
    expect(list.body.result.structuredContent.notes).toEqual([]);

    const del = await callTool("delete_note", { id }, 3, colleagueToken);
    expect(del.body.result.isError).toBe(true);

    const uri = `note://${id}`;
    const res = await rpc("resources/read", { uri }, 4, uri, colleagueToken);
    expect(res.body.error, JSON.stringify(res.body)).toBeDefined();
    const resources = await rpc("resources/list", {}, 5, undefined, colleagueToken);
    expect(resources.body.result.resources).toEqual([]);

    // And the owner's note is still there.
    const still = await callTool("get_note", { id }, 6, ownerToken);
    expect(still.body.result.structuredContent.title).toBe("Private to owner");
  });

  it("a user in a DIFFERENT company cannot read, list or delete it", async () => {
    const ownerToken = await tokenFor("other-owner@example.com");
    const id = await createNote(ownerToken, "Another company's");
    const strangerToken = await tokenFor("other-stranger@example.com");

    const read = await callTool("get_note", { id }, 1, strangerToken);
    expect(read.body.result.isError).toBe(true);
    const list = await callTool("list_notes", {}, 2, strangerToken);
    expect(list.body.result.structuredContent.notes).toEqual([]);
    const del = await callTool("delete_note", { id }, 3, strangerToken);
    expect(del.body.result.isError).toBe(true);
    const still = await callTool("get_note", { id }, 4, ownerToken);
    expect(still.body.result.isError).not.toBe(true);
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
