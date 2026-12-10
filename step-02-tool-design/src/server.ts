import { McpServer } from "@modelcontextprotocol/server";
import { registerTools } from "./tools";

// Runs once for EVERY request, never at module level. The server is stateless
// (MCP 2026-07-28 has no sessions), so each request gets a fresh McpServer and
// nothing about a request can leak into the next one.
export function createServer(): McpServer {
  const server = new McpServer({ name: "learn-mcp-step-02", version: "0.2.0" });
  registerTools(server);
  return server;
}
