import { requireMcpAuth } from "@better-auth/mcp";
import { createMcpHandler } from "agents/mcp/server";
import { createAuth } from "./auth";
import { setNotifier } from "./notifier";
import { consentPage, selectCompanyPage, signInPage } from "./pages";
import { createServer } from "./server";
import { principalFrom, principalToAuthInfo, resolveTenant } from "./tenant";

// Created once, when the Worker starts. It holds only the factory and its
// options, no request data. The factory runs for every request and gets the
// caller (checked in fetch below) from the authInfo that was passed in.
const mcp = createMcpHandler((ctx) => createServer(principalFrom(ctx.authInfo)));
// Tools use this to publish list-changed events on the handler's own bus.
setNotifier(mcp.notify);

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);

    // Sign-in, OAuth endpoints and the discovery documents clients look for
    // (/.well-known/oauth-protected-resource, oauth-authorization-server)
    // all belong to Better Auth.
    if (pathname.startsWith("/api/auth/") || pathname.startsWith("/.well-known/")) {
      return createAuth(env).handler(request);
    }

    // The pages the OAuth flow sends the person to.
    if (request.method === "GET") {
      if (pathname === "/sign-in") return signInPage();
      if (pathname === "/select-company") return selectCompanyPage();
      if (pathname === "/consent") return consentPage();
    }

    if (pathname === "/mcp") {
      // Browser preflight requests carry no token; the MCP handler answers them.
      if (request.method === "OPTIONS") return mcp(request, env, ctx);

      // 1. requireMcpAuth checks the bearer token's signature, issuer, audience
      //    and expiry. With no valid token it answers 401 with a WWW-Authenticate
      //    header that points clients at the discovery metadata.
      return requireMcpAuth(createAuth(env), async (req, claims) => {
        // 2. The token proves who the user is and which company they chose.
        //    Their CURRENT membership and role come from the database, every time.
        const tenant = await resolveTenant(env.AUTH_DB, claims);
        if (!tenant.ok) {
          return Response.json(
            {
              error: "access_denied",
              error_description:
                tenant.reason === "not_a_member"
                  ? "You are no longer a member of the company this connection was made for. Connect again and choose a company you belong to."
                  : "This token does not name a company. Connect again and choose a company.",
            },
            { status: 403 },
          );
        }
        const token = req.headers.get("authorization")?.slice(7) ?? "";
        const clientId = typeof claims.azp === "string" ? claims.azp : "unknown";
        // 3. Hand the verified caller to the MCP handler. Tools read it from there.
        return mcp.fetch(req, { authInfo: principalToAuthInfo(token, clientId, tenant.principal) });
      }, {
        // Tokens are issued for this exact address (see `resource` in auth.ts), and
        // the 401 challenge points clients at this resource's discovery document.
        resource: `${env.BETTER_AUTH_URL}/mcp`,
      })(request);
    }

    return mcp(request, env, ctx); // anything else: 404
  },
} satisfies ExportedHandler<Env>;
