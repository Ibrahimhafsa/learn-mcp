import { McpServer } from "@modelcontextprotocol/server";
import { registerPrompts } from "./prompts";
import { registerResources } from "./resources";
import type { Principal } from "./tenant";
import { registerTools } from "./tools";

// Runs once for EVERY request, never at module level. The server is stateless
// (MCP 2026-07-28 has no sessions), so each request gets a fresh McpServer and
// nothing about a request can leak into the next one.
export function createServer(principal: Principal | undefined): McpServer {
  const server = new McpServer(
    { name: "learn-mcp-step-04", version: "0.4.0" },
    // Advertise that the resource list can change, so clients know to listen.
    { capabilities: { resources: { listChanged: true }, prompts: {} } },
  );
  registerTools(server, principal);
  registerResources(server, principal);
  registerPrompts(server);
  return server;
}
