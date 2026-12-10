# Step 02 Notes

**Live MCP URL:** https://learn-mcp-step-02.hafsagenics381.workers.dev/mcp

## What I built

The step 01 server, redesigned with careful tool design. Notes are stored in Workers KV, and there are four tools:

- `create_note`: saves a new note (title, body, category) and returns its ID.
- `list_notes`: lists note summaries (ID, title, category) one page at a time.
- `get_note`: reads one note by ID.
- `delete_note`: removes one note.

Every tool has a Zod 4 input and output schema, `.describe()` text on each field, annotations, and structured output with a short text summary. Bad input returns an `isError` result that names the field and the rule, so the model can fix it and retry.

## Tool design comparison

`tool-design-comparison.md` compares the good `create_note` with the deliberately bad `doStuff` in `src/bad-tool-example.ts` (never registered). It is reasoning, not a measured result.

## Live tool-selection test in claude.ai

I sent five prompts without naming any tool:

- `list_notes`, `create_note` and `delete_note` were each picked correctly.
- "Remember that I called Ali..." was handled by Claude's built-in memory instead of `create_note`. This was a tool collision.
- I rewrote `create_note`'s description with sales-rep words (log a call, note down, remember).
- Retesting with the same Ali prompt was spoiled, because Claude's memory already held the earlier test.
- So I retested with new data. "Log a call: Sara at Hyderabad Mart..." and "Note down that supplier Quetta Dry Fruits..." both called `create_note` with the right category (`claude.png`, `claude-2.png`).
- `delete_note` ran without a confirmation prompt. The `destructiveHint` is only advice, and the host decides.

**Lesson:** descriptions raise the odds of the right choice but cannot force it.

## How to run it

Run these from inside `step-02-tool-design`:

- **Locally:** `npm run dev`
- **Test:** `npm test`
- **Deploy:** `npm run deploy`

## Notes and decisions

- Kept `@cloudflare/vitest-pool-workers`, like step 01.
- Raised `testTimeout` to 30 seconds for cold starts.
- Each request gets a fresh `McpServer`, so nothing is shared between requests.

## Testing in clients

- **claude.ai:** works (see `claude.png` and `claude-2.png`).
- **ChatGPT:** not tested, because custom MCP servers are not available on the ChatGPT Free plan.

## Reflection

- What I learned: I learned how to design clear MCP tools with proper input and output schemas.
- What was hard: It was hard to make Claude choose the correct tool because its built-in memory sometimes caused conflicts.
- What I'll learn next: I will learn how to improve tool descriptions and test MCP tools with different AI clients.
 
