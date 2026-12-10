import { createMcpHandler } from "agents/mcp/server";
import { createAuth } from "./auth";
import { setNotifier } from "./notifier";
import { createServer } from "./server";

// Created once, when the Worker starts. It holds only the factory and its
// options, no request data. It serves /mcp and answers 404 for any other path.
const mcp = createMcpHandler(createServer);
// Tools use this to publish list-changed events on the handler's own bus.
setNotifier(mcp.notify);

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    // Sign-in, OAuth endpoints and the discovery documents clients look for
    // (/.well-known/oauth-protected-resource, oauth-authorization-server,
    // openid-configuration) all belong to Better Auth.
    if (pathname.startsWith("/api/auth/") || pathname.startsWith("/.well-known/")) {
      return createAuth(env).handler(request);
    }
    return mcp(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
