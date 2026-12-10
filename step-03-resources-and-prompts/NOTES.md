# Step 03 Notes

**Live MCP URL:** https://learn-mcp-step-03.hafsagenics381.workers.dev/mcp

## What I built

The step 02 notes server, now offering the same notes all three ways:

- **Tools** (unchanged): `create_note`, `list_notes`, `get_note`, `delete_note`.
- **Resources:** every note is a resource at `note://{id}`, listed by `resources/list` and read by `resources/read`. The list shows title and category only, and the read returns the full text.
- **Prompt:** `summarize_notes`, with an optional `tag` (`general`, `customer`, `supplier` or `order`).
- **List-changed notification:** `create_note` and `delete_note` tell clients the resource list changed.

## The three primitives and who controls each

| Primitive | Who controls it | What it is |
| --- | --- | --- |
| **Tool** | The model | An action the model chooses to call, with arguments it picks. It may have side effects. |
| **Resource** | The app or user | Read-only data at a URI that the host lists and attaches to the chat. |
| **Prompt** | The user | A message template a person picks (often from a slash menu) and fills in. |

## Why MCP prompts are rarely used today, and how a skill differs

Prompts are still in the spec, but few servers use them. Hosts show them in different ways (some in a slash menu, some not at all), the user has to go and find one, and a prompt is only a block of text that the user sends. A skill served over MCP (step 10) is different:

- **Who picks it:** the model decides when a skill is relevant, instead of the user hunting through a menu.
- **When it loads:** on demand. The model sees a short description, and loads the full instructions only when needed, so it costs almost no context until then. A prompt is injected whole, when the user picks it.
- **Why it works better across clients:** a skill is served as `skill://` resources and read with `resources/read`, so it does not depend on each host having a prompt picker. Reading resources is a more widely supported path.

So this step keeps one small prompt, and step 10 is where reusable procedures properly belong.

## Tool, resource or prompt?

| Feature | Kind | Why |
| --- | --- | --- |
| `create_note` | Tool | It writes data and the model decides when to call it. |
| `delete_note` | Tool | It changes data, so it must be a model-chosen, annotated action. |
| `list_notes` | Tool | The model chooses the page size and cursor. It is also the portable route to the notes in clients that don't show resources. |
| `get_note` | Tool | The model reads a note it picked while answering, with no user attachment step. |
| `note://{id}` | Resource | Read-only data with a stable address that a person can attach to a chat. |
| `summarize_notes` | Prompt | A ready-made request a person starts. It does no work itself and only tells the model which tools to use. |

**Suggestions:**

- Nothing needs to move. Writes stay as tools, and reading a resource has no side effects.
- `list_notes` and `get_note` overlap with the resources on purpose. Hosts differ in whether they show resources, so a tool route to the same data keeps the server portable.
- Searching notes by a word should be a tool, not a resource, because the model supplies the search term. There is no such tool yet.
- Later, `summarize_notes` is the best candidate to become a skill (step 10).

## Checked by hand: the list-changed notification

I ran the README's two-curl check against `npm run dev`:

1. One curl sent `subscriptions/listen` with `resourcesListChanged: true` and held the stream open.
2. A second curl called `create_note` while it was open.

The stream first showed `notifications/subscriptions/acknowledged`, then `notifications/resources/list_changed` right after the note was created. So it works. No automated test covers it.

## Limits

**The notification only reaches some clients.**

- It goes out on the handler's in-process event bus, to clients that have an open `subscriptions/listen` stream on that same handler.
- Every request is stateless and gets a fresh server, so nothing remembers who connected earlier. Another Worker instance has a different bus, so a stream held open there would not hear the event.
- A client with no open stream gets nothing, and the call is a harmless no-op.
- That is fine for this step, because the notification is only a hint. A client that misses it still gets the current list the next time it calls `resources/list`, and the tools always read KV directly. Reaching every instance would need an external bus, which is out of scope.

**`resources/list` shows only the first 100 notes.** The SDK does not pass the client's cursor to the list callback, so there is no second page. Use `list_notes` (which has `cursor`) to go further.

## How to run it

Run these from inside `step-03-resources-and-prompts`:

- **Locally:** `npm run dev`
- **Test:** `npm test` (21 tests: errors, concurrency, resources and prompts)
- **Deploy:** `npm run deploy`, after creating the KV namespace and pasting its ID into `wrangler.jsonc`

## Notes and decisions

- Kept `@cloudflare/vitest-pool-workers`, like steps 01 and 02. `npm test` prints a notice that it was renamed.
- `npm install` needed `--legacy-peer-deps`, like step 01.
- **7 `npm audit` warnings are left unfixed on purpose.** `npm audit fix --force` can make breaking upgrades, and this step pins its versions. I have not reviewed what they are.

## Testing in clients

## Testing in clients

- **claude.ai:** the tools work (`claude.png`: create_note was called for "Log a call: Bilal at Sukkur Traders..."). claude.ai's "+" menu shows only an on/off toggle for a custom connector, with no way to attach its resources or run its prompts (`claude-menu.png`).
- **MCP Inspector:** the note resource reads correctly (`inspector-resource.png`) and the summarize_notes prompt returns its message with the customer tag (`inspector-prompt.png`).
- **ChatGPT:** not tested, because custom MCP servers are not available on the ChatGPT Free plan.

## Reflection

- What I learned: I learned the difference between MCP tools, resources and prompts and how each one works.
- What was hard: Understanding how resource update notifications work and their limitations was challenging.
- What I'll learn next: I will learn how to build more advanced MCP features and make them work across different clients.