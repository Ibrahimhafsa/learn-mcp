import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

// Stateless-server check: 20 requests in flight at once, each greeting a
// different name. If anything about a request leaked into shared state, a
// reply would carry another request's name.
const PROTOCOL_VERSION = "2026-07-28";

async function callGreet(name: string, id: number) {
  const res = await exports.default.fetch("http://example.com/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": PROTOCOL_VERSION,
      // Headers must agree with the body so gateways can route without parsing it.
      "mcp-method": "tools/call",
      "mcp-name": "greet",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: {
        name: "greet",
        arguments: { name },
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

describe("greet under concurrency", () => {
  it("gives each of 20 concurrent calls its own name", async () => {
    const names = Array.from({ length: 20 }, (_, i) => `Person${i}`);
    const results = await Promise.all(names.map((n, i) => callGreet(n, i + 1)));

    results.forEach((r, i) => {
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body.id).toBe(i + 1);
      expect(r.body.result.isError).not.toBe(true);
      expect(r.body.result.structuredContent.greeting).toBe(
        `Hello, ${names[i]}! Welcome to Stockroom.`,
      );
    });
  });
});
