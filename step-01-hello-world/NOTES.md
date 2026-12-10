# Step 01 Notes

**Live MCP URL:** https://learn-mcp-step-01.hafsagenics381.workers.dev/mcp

## What I built

A minimal remote MCP server on Cloudflare Workers with two tools:

- `greet`: says hello to a name.
- `get_time`: returns the current time.

The handler is created once at module level, and each request gets a fresh `McpServer` from a factory function. That way no state is shared between requests.

## How to run it

Run these from inside `step-01-hello-world`:

- **Locally:** `npm run dev` (serves `/mcp` through `wrangler dev`).
- **Test:** `npm test`, then try the tools in the MCP Inspector against the local `/mcp` URL.
- **Deploy:** `npm run deploy`.

## Notes and decisions

- The README says `@cloudflare/vitest-plugin`, but I used `@cloudflare/vitest-pool-workers`.
- `npm install` needed `--legacy-peer-deps`.
- The test config overrides `compatibility_date`, because the test runtime only supports dates up to 2026-08-22.
- The concurrency test passes, but it does not yet catch a module-level `McpServer`, because `greet` keeps no per-request state.
- On Windows, workerd needed the latest VC++ Redistributable.

## Testing in clients

- **claude.ai:** works (see `claude.png`).
- **ChatGPT:** not tested, because custom MCP servers are not available on the ChatGPT Free plan.

## Reflection
- What I learned: How a remote MCP server works, and why each request needs its own new McpServer so users' data never mixes.
- What was hard: workerd crashed on Windows, and npm install broke after a power cut. I fixed them with the VC++ Redistributable and a clean reinstall.
- What I'll learn next: Better tool design (Step 02) and adding sign-in with Better Auth.