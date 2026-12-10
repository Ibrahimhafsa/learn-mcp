# Step 04 notes

**Live MCP URL:** https://learn-mcp-step-04.hafsagenics381.workers.dev/mcp

Defence video: (link to come)

## How sign-in works

- **Better Auth on D1.** Users, sessions, companies and OAuth tokens live in this step's own D1 database (`learn-mcp-step-04-auth`). People sign in with email and password.
- **`mcp()`** is the OAuth server. It issues tokens meant for `/mcp` only, and publishes the discovery documents clients read.
- **`cimd()`** lets a client use an https URL as its ID, so nothing is registered in advance. Dynamic Client Registration stays on only as the fallback.
- **`jwt()`** creates the signing keys, so `/mcp` can check a token without calling the database.
- **Organization plugin.** A company is an organization, and the only roles are `admin` and `member`. On a person's first sign-in the server creates a personal company and makes them its admin.
- **Company picker.** A person in more than one company picks which one the connection is for.
- **Consent.** The consent page names the client, the company, the scopes and the address the client will be sent to. The chosen company is written into the access token as `org_id`.

## How `/mcp` is protected

A request with no valid token gets `401` and a `WWW-Authenticate` header that points to `/.well-known/oauth-protected-resource/mcp`. That is how a client finds where to sign in. The server checks the token's signature, issuer, audience and expiry before anything else runs.

## Where user, company and role come from

- The user is `sub` and the company is `org_id`, both from the **verified token**. They never come from tool input, and no tool takes a company or user ID.
- The **role is read from the `member` table on every request**, not from the token. A demoted admin is refused on the very next call, and a removed member gets `403`.

## Per-user notes and the admin tool

- Every note is stored under the KV key `org:<orgId>:user:<userId>:note:<noteId>`, and listing only scans that prefix. This applies to the tools and the `note://` resources.
- `list_company_members` is **admin-only**. A member gets a clear "403 Forbidden" tool error.
- **Scopes:** `notes:read` allows reading (`list_notes`, `get_note`, the resources, `list_company_members`). `notes:write` allows `create_note` and `delete_note`.

## Tenant isolation proof

- **claude.ai** (`claude.png`): I created a note, and `list_company_members` showed only me (Hafsa) as admin.
- **MCP Inspector**, signed in as a second user, Ahmed:
  - `list_notes` returned "No notes yet" (`isolation-list.png`).
  - Asking for my note by ID returned "No note has the ID note_2d7d14789422" (`isolation-get.png`).
  - `list_company_members` showed only Ahmed (`isolation-members.png`).

## Security review

Fixed:

1. A `304 Not Modified` from the CIMD fetcher crashed (a 304 cannot have a body). It now passes through, so revalidation with `If-None-Match` works.
2. The fetcher now refuses redirects (301, 302, 303, 307, 308).
3. Fetcher hardening: body read with a 64 KB cap, standard https port only, conditional headers forwarded, stale encoding headers removed.
4. Scopes are enforced: reading needs `notes:read`, changing needs `notes:write`.
5. The pages send a nonce-based Content Security Policy and refuse to navigate to script-running URLs.
6. The consent page shows the host the client will redirect to.

Open items:

- Client registration is open, with no limit on how many clients can register.
- Sign-in rate limiting is Better Auth's default, which is in memory per isolate.
- There is no email verification.
- The discovery documents have no CORS headers, so browser-based clients may not read them.
- "List changed" events go to every open stream, not just the same company.

## Notes and decisions

- **Stayed on Wrangler**, like steps 1 to 3, because the bootcamp moved to the `cf` CLI while I was building.
- **`ZodLazy is not a constructor`:** Better Auth imports `zod/v4`, which bundled a second copy of Zod next to `zod`. The alias `"zod/v4": "zod"` in `wrangler.jsonc` keeps one copy.
- **Audience bug:** `/mcp` first rejected every token because it checked for audience `/api/auth` instead of `/mcp`. I fixed it by passing the `/mcp` resource explicitly.
- **62 tests** pass (`npm test`), including real OAuth tokens, cross-user and cross-company checks, forged tokens, scopes and the fetcher.

## Testing in clients

- **claude.ai:** works.
- After the scope fix and redeploy, reconnecting hit a browser `ERR_QUIC_PROTOCOL_ERROR`. That is a browser network issue, not the server.
- **ChatGPT:** not tested. Custom MCP servers are not available on the ChatGPT Free plan.

## Reflection

- What I learned: I learned how OAuth authentication, user roles, permissions and tenant isolation work in an MCP server.
- What was hard: Implementing secure authentication and making sure users could only access their own company's data was challenging.
- What I'll learn next: I will learn how to build more secure and advanced MCP applications with better user access control.
