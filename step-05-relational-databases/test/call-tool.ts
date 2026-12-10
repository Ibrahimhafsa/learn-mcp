import { exports } from "cloudflare:workers";
import { getCurrentToken } from "./rpc";

// Sends one tools/call request to the Worker, the way a client would.
const PROTOCOL_VERSION = "2026-07-28";

export async function callTool(name: string, args: Record<string, unknown>, id: number, token: string | undefined = getCurrentToken()) {
  const res = await exports.default.fetch("http://example.com/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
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
