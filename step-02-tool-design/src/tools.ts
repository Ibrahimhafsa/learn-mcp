import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// Tool names, descriptions and schemas are prompts: the model reads them to
// decide when to call a tool and what to pass, so they say what and when.

const greetInput = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .describe("The name of the person to greet, for example 'Amina'."),
});

const greetOutput = z.object({ greeting: z.string() });

const getTimeInput = z.object({
  timezone: z
    .string()
    .max(64)
    .optional()
    .describe(
      "An IANA timezone name such as 'Asia/Karachi' or 'America/New_York'. Defaults to 'UTC'.",
    ),
});

const getTimeOutput = z.object({
  timezone: z.string(),
  utc: z.string().describe("The current instant as an ISO 8601 UTC string."),
  local: z.string().describe("The current date and time in the requested timezone."),
});

export function registerTools(server: McpServer): void {
  server.registerTool(
    "greet",
    {
      title: "Greet someone",
      description:
        "Returns a friendly greeting for one person. Use it when the user asks to greet or welcome someone by name.",
      inputSchema: greetInput,
      outputSchema: greetOutput,
      annotations: { readOnlyHint: true },
    },
    async ({ name }) => {
      const greeting = `Hello, ${name}! Welcome to Stockroom.`;
      return {
        content: [{ type: "text", text: greeting }],
        structuredContent: { greeting },
      };
    },
  );

  server.registerTool(
    "get_time",
    {
      title: "Get the current time",
      description:
        "Returns the current date and time in an IANA timezone (default UTC). Use it when the user asks what time or date it is, here or somewhere else.",
      inputSchema: getTimeInput,
      outputSchema: getTimeOutput,
      annotations: { readOnlyHint: true },
    },
    async ({ timezone = "UTC" }) => {
      const now = new Date();
      let local: string;
      try {
        // Intl throws a RangeError for a name it does not know, which is how
        // we validate against the IANA database without shipping our own list.
        local = new Intl.DateTimeFormat("en-GB", {
          timeZone: timezone,
          dateStyle: "full",
          timeStyle: "long",
        }).format(now);
      } catch {
        // A recoverable error: isError tells the model the call failed, and the
        // text says how to fix it so it can retry with a valid name.
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `'${timezone}' is not a valid IANA timezone. Use a name like 'UTC', 'Asia/Karachi' or 'America/New_York', or omit the timezone to get UTC.`,
            },
          ],
        };
      }
      const result = { timezone, utc: now.toISOString(), local };
      return {
        content: [{ type: "text", text: `${local} (${timezone})` }],
        structuredContent: result,
      };
    },
  );
}
