import { createMcpHandler } from "agents/mcp/server";
import { McpServer } from "@modelcontextprotocol/server";

// Runs once for EVERY request, never at module level. The server is stateless
// (MCP 2026-07-28 has no sessions), so each request gets a fresh McpServer and
// nothing about a request can leak into the next one. Tools are added in the
// next stage.
function createServer(): McpServer {
  return new McpServer({ name: "learn-mcp-step-01", version: "0.1.0" });
}

// Created once, when the Worker starts. It holds only the factory and its
// options, no request data. It serves /mcp and answers 404 for any other path.
const mcp = createMcpHandler(createServer);

export default {
  fetch: mcp,
} satisfies ExportedHandler;
