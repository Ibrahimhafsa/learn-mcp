# Tool design comparison: `create_note` vs `doStuff`

Both tools save a note to KV. The good one is `create_note` in `src/tools.ts`. The bad one is `doStuff` in `src/bad-tool-example.ts`, which is never registered, so the model never sees it.

The model decides which tool to call, and with what arguments, from the tool list alone: the name, the description and the schemas. It cannot read your code. So the design is the instruction.

| | Good: `create_note` | Bad: `doStuff` |
| --- | --- | --- |
| **Name** | Verb plus noun, says what it does | Says nothing, so the model can't match it to "save this note" |
| **Description** | Says when to use it, what it returns and what it can't do ("cannot edit an existing note") | None |
| **Input fields** | `title`, `body`, `category`: names that explain themselves | `a`, `b`, `type`, `flag`: the model has to guess |
| **Limits** | `title` 1 to 100 characters, `body` 1 to 2000 | None, so any length goes into KV |
| **Choices** | `category` is an enum with a default | `type` is a free string, so the model invents values |
| **Parameter help** | Every field has a `.describe()` | None |
| **Result** | Structured output with the new `id`, plus a text summary | A bare `"ok"`, so the model can't refer to the note again |
| **Errors** | An `isError` result that names the field and the rule | `throw new Error("bad input")`: no hint about what to fix |
| **Annotations** | Not read-only, not destructive, not idempotent | None, so the host assumes the worst case, or auto-approves a write without noticing it is one |
| **ID** | Random, unique | `Date.now()`: two calls in one millisecond overwrite each other |

## Why the good version is called correctly more often

1. **It gets picked at the right time.** "Remember this" matches `create_note`'s description. Nothing matches `doStuff`, so the model skips it or picks it for the wrong job.
2. **The arguments are right the first time.** Clear names, limits and an enum leave little room for a wrong value.
3. **A wrong call is cheap to fix.** If the model does send something invalid, `create_note` returns an error such as `title: Invalid input: expected string, received undefined`, and the model corrects itself and retries. A throw gives it nothing to act on.
4. **The next step works.** The returned `id` lets the model call `get_note` or `delete_note` on the same note.
5. **The host can protect the user.** Annotations tell the host which tools only read and which change data.

This comparison is reasoning, not a measured result. To see the difference yourself, register `doStuff` for a moment and ask Claude to "save a note about the supplier call". Then ask the same thing with only `create_note` registered, and compare how each tool gets chosen and what arguments it receives.
