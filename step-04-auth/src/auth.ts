import { cimd } from "@better-auth/cimd";
import { mcp } from "@better-auth/mcp";
import { betterAuth } from "better-auth";
import { jwt, organization } from "better-auth/plugins";
import { adminAc, memberAc } from "better-auth/plugins/organization/access";
import { fetchClientMetadataResource } from "./oauth-network";

// Better Auth reads D1 through the Worker binding, so it is built per request
// from `env` (a Worker has no process.env to read at module load).
export function createAuth(env: Env) {
  const baseURL = env.BETTER_AUTH_URL;

  const auth = betterAuth({
    // Where this server lives. Every OAuth address (issuer, token endpoint,
    // discovery documents) is built from it, so it must match the public URL.
    baseURL,
    // Signs and encrypts cookies and secrets. Comes from .dev.vars locally and
    // `wrangler secret put` in production; never written in code.
    secret: env.BETTER_AUTH_SECRET,
    // Passing the D1 binding is enough: Better Auth detects it and uses its D1 adapter.
    database: env.AUTH_DB,
    // The sign-in method for people. The OAuth login page uses it. (Social or
    // company single sign-on can be added later without changing the rest.)
    emailAndPassword: { enabled: true },

    plugins: [
      // Creates the signing keys and publishes them at /api/auth/jwks, so access
      // tokens are JWTs the MCP server can verify without a database call.
      jwt(),

      // Companies and roles. A "company" is an organization. Only two roles exist.
      organization({
        roles: { admin: adminAc, member: memberAc },
        // The person who creates a company becomes its admin (there is no owner role).
        creatorRole: "admin",
        // Companies are created by the server at first sign-in, not by users.
        allowUserToCreateOrganization: false,
      }),

      // mcp() IS the OAuth server (do not also add oauthProvider()). It issues
      // tokens, and it serves the "protected resource" metadata MCP clients read.
      mcp({
        // Pages the OAuth flow sends the person to (built later in this step).
        loginPage: "/sign-in",
        consentPage: "/consent",
        // The canonical address of the protected resource. Tokens are issued
        // for exactly this audience, so a token for another server is refused here.
        resource: `${baseURL}/mcp`,
        // What a client may ask for. Anything else is rejected.
        scopes: ["openid", "profile", "email", "offline_access", "notes:read", "notes:write"],
        // Fallback only: Dynamic Client Registration lets a client that has no
        // metadata document register itself. CIMD (below) is the preferred way.
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        // After sign-in, and before consent, a person with more than one company
        // picks which one this connection is for. Consent is stored per company,
        // so allowing Claude for one company says nothing about another.
        postLogin: {
          page: "/select-company",
          consentReferenceId: ({ session }) => {
            const orgId = (session as { activeOrganizationId?: string | null }).activeOrganizationId;
            if (!orgId) throw new Error("Choose a company before connecting.");
            return orgId;
          },
          shouldRedirect: async ({ session, isContinuation }) => {
            const rows = await env.AUTH_DB.prepare(
              "SELECT organizationId FROM member WHERE userId = ?",
            )
              .bind(session.userId)
              .all<{ organizationId: string }>();
            const active = (session as { activeOrganizationId?: string | null }).activeOrganizationId;
            // Coming back from the picker: only go on if the chosen company is
            // one this person belongs to.
            if (isContinuation) return !rows.results.some((r) => r.organizationId === active);
            return rows.results.length > 1;
          },
        },
        // The company the person chose goes INTO the access token as org_id.
        // The MCP server trusts it because the token is signed; no tool argument
        // can change it. (The user ID is the standard `sub` claim.)
        customAccessTokenClaims: ({ referenceId }) => ({ org_id: referenceId }),
      }),

      // Client ID Metadata Documents: a client's client_id is an https URL that
      // serves its own name and redirect URIs, so nothing is registered in advance.
      cimd({
        fetchClientMetadataResource,
        // The rules the MCP 2026-07-28 spec pins for these documents.
        metadataProfile: "mcp-2026-07-28",
      }),
    ],

    databaseHooks: {
      session: {
        create: {
          // Runs on every sign-in, before the session is saved. On a person's
          // first sign-in they have no company yet, so give them a personal one
          // they administer; then start the session inside their earliest company.
          before: async (session) => {
            const findCompany = () =>
              env.AUTH_DB.prepare(
                "SELECT organizationId FROM member WHERE userId = ? ORDER BY createdAt LIMIT 1",
              )
                .bind(session.userId)
                .first<{ organizationId: string }>();

            let row = await findCompany();
            if (!row) {
              const user = await env.AUTH_DB.prepare("SELECT name, email FROM user WHERE id = ?")
                .bind(session.userId)
                .first<{ name: string; email: string }>();
              await auth.api.createOrganization({
                body: {
                  name: `${user?.name || user?.email.split("@")[0] || "My"}'s company`,
                  slug: `personal-${session.userId.toLowerCase()}`,
                  userId: session.userId, // server-side call: no browser session to read it from
                },
              });
              row = await findCompany();
            }
            return { data: { ...session, activeOrganizationId: row?.organizationId ?? null } };
          },
        },
      },
    },
  });

  return auth;
}
