import { McpServer } from "@modelcontextprotocol/server";
import type { Caller } from "./tenant";
import { registerTools } from "./tools";

// Runs once for EVERY request, never at module level. The server is stateless
// (MCP 2026-07-28 has no sessions), so each request gets a fresh McpServer and
// nothing about a request can leak into the next one.
export function createServer(caller: Caller | undefined): McpServer {
  const server = new McpServer({ name: "learn-mcp-step-05", version: "0.5.0" });
  registerTools(server, caller);
  return server;
}
