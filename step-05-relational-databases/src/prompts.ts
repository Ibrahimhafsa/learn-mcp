import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// A prompt is a message template a PERSON picks (often from a slash menu).
// It does no work itself: it returns messages, and the model does the work in
// the chat. So these messages tell the model which tools and resources to use.
// The tag values match the note categories in tools.ts.
const summarizeNotesArgs = z.object({
  tag: z
    .enum(["general", "customer", "supplier", "order"])
    .optional()
    .describe("Only summarize notes in this category. Leave empty to summarize every note."),
});

export function registerPrompts(server: McpServer): void {
  server.registerPrompt(
    "summarize_notes",
    {
      title: "Summarize my notes",
      description:
        "Asks the assistant to summarize the saved Stockroom notes, optionally only one category, for a weekly update.",
      argsSchema: summarizeNotesArgs,
    },
    ({ tag }) => {
      const scope = tag ? `the notes in the '${tag}' category` : "all of my saved notes";
      const filter = tag
        ? `Call list_notes and keep only the notes whose category is '${tag}'. `
        : "Call list_notes to see what exists. ";
      return {
        description: tag ? `Summary of '${tag}' notes` : "Summary of all notes",
        messages: [
          {
            role: "user" as const,
            content: {
              type: "text" as const,
              text:
                `Summarize ${scope}. ${filter}` +
                "If a result has nextCursor, keep calling list_notes with it until there are no more pages. " +
                "Then read each note's full text with get_note (or its note://{id} resource if it is attached), " +
                "because the list shows only titles. " +
                "Write a short summary with one bullet per note, grouped by category, and end with any follow-ups the notes mention. " +
                "Use only what the notes say, and if there are no matching notes, say so instead of inventing any.",
            },
          },
        ],
      };
    },
  );
}
