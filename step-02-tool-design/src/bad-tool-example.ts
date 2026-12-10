import type { McpServer } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { z } from "zod";

// A DELIBERATELY BAD tool, kept only to compare with create_note in tools.ts
// (see ../tool-design-comparison.md). It is never imported by server.ts, so it
// is not registered and the model never sees it. Do not copy this style.

export function registerBadExample(server: McpServer): void {
  server.registerTool(
    // Bad: a vague name. Nothing says it saves a note, so the model cannot
    // tell this from any other tool, or know when to call it.
    "doStuff",
    {
      // Bad: no title and no description. The description is the only thing
      // the model reads before deciding to call a tool.
      //
      // Bad: a loose schema. Meaningless names, no limits, nothing described,
      // and every field a free string, so "type" can be anything at all.
      inputSchema: z.object({
        a: z.string(),
        b: z.string().optional(),
        type: z.string().optional(),
        flag: z.string().optional(),
      }),
      // Bad: no outputSchema and no annotations. A host cannot tell that this
      // writes data, so it cannot ask the user before running it.
    },
    async ({ a, b, type }) => {
      // Bad: throws on a bad input, so the model gets a generic protocol
      // failure with nothing it can fix, instead of a readable error result.
      if (!b) throw new Error("bad input");
      const id = Date.now().toString();
      // Bad: an ID that two calls in the same millisecond share, so one note
      // silently overwrites the other, and nothing checks the lengths.
      await env.NOTES.put(id, JSON.stringify({ a, b, type }));
      // Bad: a bare "ok" with no ID, so the model cannot refer to the note again.
      return { content: [{ type: "text", text: "ok" }] };
    },
  );
}
