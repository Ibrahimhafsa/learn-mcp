import type { McpServer } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { resourcesChanged } from "./notifier";

// Tool names, descriptions and schemas are prompts: the model reads them to
// decide when to call a tool and what to pass, so they say what and when,
// and what each tool does NOT do.
//
// Notes live in Workers KV (the NOTES binding), never in a variable. Cloudflare
// may run many copies of this Worker and starts or stops them at will, so a
// module-level Map would be empty on the next call, or different in each copy.

const CATEGORIES = ["general", "customer", "supplier", "order"] as const;
export const NOTE_ID = /^note_[a-f0-9]{12}$/;
export const KEY_PREFIX = "note:";

const noteId = z
  .string()
  .regex(NOTE_ID, "A note ID looks like 'note_' followed by 12 hex characters.")
  .describe("The note's ID, as returned by create_note or list_notes, e.g. 'note_3f9a1c07b2de'.");

const category = z.enum(CATEGORIES);

// What list_notes shows: enough to choose a note, never the full text.
const noteSummary = z.object({
  id: z.string(),
  title: z.string(),
  category,
  createdAt: z.string().describe("ISO 8601 UTC time the note was created."),
});

const noteFull = noteSummary.extend({ body: z.string() });

const listNotesInput = z.object({
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .default(20)
    .describe("How many summaries to return, 1 to 50. Defaults to 20."),
  cursor: z
    .string()
    .min(1)
    .max(1024)
    .optional()
    .describe("The nextCursor from the previous list_notes result, to get the next page. Omit for the first page."),
});

const listNotesOutput = z.object({
  notes: z.array(noteSummary),
  nextCursor: z.string().optional().describe("Pass this as cursor to get the next page. Absent on the last page."),
});

const getNoteInput = z.object({ id: noteId });

const createNoteInput = z.object({
  title: z.string().trim().min(1).max(100).describe("A short title, up to 100 characters, such as 'Call with Ali, Karachi Foods'."),
  body: z.string().trim().min(1).max(2000).describe("The note text, up to 2000 characters."),
  category: category
    .default("general")
    .describe(
      "What the note is about: 'customer' for a customer or contact at one (like Ali at Karachi Foods), 'supplier' for a supplier, 'order' for a specific order, otherwise 'general'. Defaults to 'general'.",
    ),
});

const createNoteOutput = z.object({ id: z.string(), title: z.string(), category });

const deleteNoteInput = z.object({ id: noteId });

const deleteNoteOutput = z.object({ id: z.string(), deleted: z.literal(true) });

// KV list() hands back this metadata with each key, so list_notes does not
// have to read every note's full text.
export type NoteMeta = z.infer<typeof noteSummary>;
export type Note = z.infer<typeof noteFull>;

function errorResult(text: string) {
  // isError tells the model the call failed; the text says how to recover.
  return { isError: true as const, content: [{ type: "text" as const, text }] };
}

function notFound(id: string) {
  return errorResult(`No note has the ID '${id}'. Call list_notes to see the IDs that exist.`);
}

export function registerTools(server: McpServer): void {
  server.registerTool(
    "list_notes",
    {
      title: "List notes",
      description:
        "Lists saved notes as short summaries (ID, title, category, created time), one page at a time. Use it to find a note or to see what exists. It does not return note text: call get_note with an ID to read one note. If a result has nextCursor, pass it back as cursor to continue.",
      inputSchema: listNotesInput,
      outputSchema: listNotesOutput,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ limit, cursor }) => {
      const page = await env.NOTES.list<NoteMeta>({ prefix: KEY_PREFIX, limit, cursor });
      const notes = page.keys.flatMap((k) => (k.metadata ? [k.metadata] : []));
      const nextCursor = page.list_complete ? undefined : page.cursor;
      const text =
        notes.length === 0
          ? cursor
            ? "No notes found after that cursor. Call list_notes without a cursor to start from the first page."
            : "No notes yet."
          : `${notes.length} note(s)${nextCursor ? " (more available, pass nextCursor as cursor)" : ""}:\n` +
            notes.map((n) => `- ${n.id} [${n.category}] ${n.title}`).join("\n");
      return {
        content: [{ type: "text", text }],
        structuredContent: { notes, ...(nextCursor ? { nextCursor } : {}) },
      };
    },
  );

  server.registerTool(
    "get_note",
    {
      title: "Get a note",
      description:
        "Returns the full text of one note by its ID. Use it after list_notes or create_note, when the user wants to read a specific note. It cannot search by words: if you don't have the ID, call list_notes first.",
      inputSchema: getNoteInput,
      outputSchema: noteFull,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ id }) => {
      const note = await env.NOTES.get<z.infer<typeof noteFull>>(KEY_PREFIX + id, "json");
      if (!note) return notFound(id);
      return {
        content: [{ type: "text", text: `${note.title} [${note.category}]\n\n${note.body}` }],
        structuredContent: note,
      };
    },
  );

  server.registerTool(
    "create_note",
    {
      title: "Create a note",
      description:
        "Saves a note on a Stockroom account (a customer, a supplier or an order) and returns its ID. It fits requests like 'remember that I called Ali at Karachi Foods and he wants a price list on Friday', 'note down', 'log a call' or 'save this' about a customer, supplier or order. The note is stored in Stockroom, so it can be listed with list_notes and read with get_note later, from any conversation. It always makes a new note; it cannot edit an existing one, and calling it twice with the same text saves two notes.",
      inputSchema: createNoteInput,
      outputSchema: createNoteOutput,
      // Adds data but removes none; not idempotent, because each call adds a note.
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async ({ title, body, category }) => {
      const id = `note_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
      const meta: NoteMeta = { id, title, category, createdAt: new Date().toISOString() };
      await env.NOTES.put(KEY_PREFIX + id, JSON.stringify({ ...meta, body }), { metadata: meta });
      // The resource list changed: tell clients that have a subscriptions/listen stream open.
      resourcesChanged();
      return {
        content: [{ type: "text", text: `Created note ${id}: ${title}` }],
        structuredContent: { id, title, category },
      };
    },
  );

  server.registerTool(
    "delete_note",
    {
      title: "Delete a note",
      description:
        "Permanently deletes one note by its ID. Use it only when the user asks to delete or remove a specific note; it cannot be undone. If the user didn't give an ID, call list_notes to find it and confirm which note they mean.",
      inputSchema: deleteNoteInput,
      outputSchema: deleteNoteOutput,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
    async ({ id }) => {
      // KV deletes a missing key without complaint, so check first to give the
      // model a clear error instead of a false "deleted".
      const exists = await env.NOTES.get(KEY_PREFIX + id);
      if (exists === null) return notFound(id);
      await env.NOTES.delete(KEY_PREFIX + id);
      resourcesChanged();
      return {
        content: [{ type: "text", text: `Deleted note ${id}.` }],
        structuredContent: { id, deleted: true as const },
      };
    },
  );
}
