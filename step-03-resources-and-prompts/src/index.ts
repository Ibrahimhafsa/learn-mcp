import { createMcpHandler } from "agents/mcp/server";
import { createServer } from "./server";

// Created once, when the Worker starts. It holds only the factory and its
// options, no request data. It serves /mcp and answers 404 for any other path.
const mcp = createMcpHandler(createServer);

export default {
  fetch: mcp,
} satisfies ExportedHandler;
