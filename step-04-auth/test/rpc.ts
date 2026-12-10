import { exports } from "cloudflare:workers";

// Sends any one MCP request to the Worker, the way a client would. In
// 2026-07-28 there is no handshake: each request carries its own version
// and capabilities in _meta, and routing headers that match the body.
const PROTOCOL_VERSION = "2026-07-28";

// Every request needs a bearer token now. Tests pick who they are with useToken().
let currentToken: string | undefined;
export function useToken(token: string | undefined) {
  currentToken = token;
}
export const getCurrentToken = () => currentToken;

export async function rpc(
  method: string,
  params: Record<string, unknown>,
  id: number,
  name?: string,
  token: string | undefined = currentToken,
) {
  const res = await exports.default.fetch("http://example.com/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      "mcp-protocol-version": PROTOCOL_VERSION,
      "mcp-method": method,
      ...(name ? { "mcp-name": name } : {}),
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
  const text = await res.text();
  const json = text.trimStart().startsWith("{")
    ? text
    : text
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trim())
        .find((l) => l.startsWith("{"));
  return { status: res.status, body: JSON.parse(json ?? "null") };
}
