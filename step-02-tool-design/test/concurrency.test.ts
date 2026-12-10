import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

// Stateless-server check: 20 requests in flight at once, each creating a note
// with its own title. Every note must come back with its own text from KV, and
// all 20 must be listed. If a reply carried another request's data, or notes
// were kept in the Worker's memory, this would fail.
const PROTOCOL_VERSION = "2026-07-28";

async function callTool(name: string, args: Record<string, unknown>, id: number) {
  const res = await exports.default.fetch("http://example.com/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": PROTOCOL_VERSION,
      // Headers must agree with the body so gateways can route without parsing it.
      "mcp-method": "tools/call",
      "mcp-name": name,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: {
        name,
        arguments: args,
        // No handshake in 2026-07-28: every request says who is calling.
        _meta: {
          "io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
  const text = await res.text();
  // The reply may be plain JSON or one SSE "data:" event; handle both.
  const json = text.trimStart().startsWith("{")
    ? text
    : text
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trim())
        .find((l) => l.startsWith("{"));
  return { status: res.status, body: JSON.parse(json ?? "null") };
}

describe("notes under concurrency", () => {
  it("keeps each of 20 concurrent notes separate and readable by ID", async () => {
    const created = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        callTool("create_note", { title: `Note ${i}`, body: `Body ${i}` }, i + 1),
      ),
    );
    const ids = created.map((r, i) => {
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body.id).toBe(i + 1);
      expect(r.body.result.isError).not.toBe(true);
      return r.body.result.structuredContent.id as string;
    });
    expect(new Set(ids).size).toBe(20);

    const read = await Promise.all(ids.map((id, i) => callTool("get_note", { id }, 100 + i)));
    read.forEach((r, i) => {
      expect(r.body.result.isError).not.toBe(true);
      expect(r.body.result.structuredContent).toMatchObject({
        id: ids[i],
        title: `Note ${i}`,
        body: `Body ${i}`,
        category: "general",
      });
    });

    const list = await callTool("list_notes", { limit: 50 }, 200);
    const listed = (list.body.result.structuredContent.notes as { id: string }[]).map((n) => n.id);
    expect(listed.sort()).toEqual([...ids].sort());
  }, 30_000);

  it("deletes a note and then reports it missing", async () => {
    const made = await callTool("create_note", { title: "Temp", body: "Delete me" }, 1);
    const id = made.body.result.structuredContent.id as string;

    const del = await callTool("delete_note", { id }, 2);
    expect(del.body.result.structuredContent).toEqual({ id, deleted: true });

    const again = await callTool("get_note", { id }, 3);
    expect(again.body.result.isError).toBe(true);
    expect(again.body.result.content[0].text).toContain("list_notes");
  });
});
