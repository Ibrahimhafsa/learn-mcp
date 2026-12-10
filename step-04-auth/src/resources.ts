import { ResourceNotFoundError, ResourceTemplate } from "@modelcontextprotocol/server";
import type { McpServer } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { KEY_PREFIX, NOTE_ID, type Note, type NoteMeta } from "./tools";

// Notes as resources. A resource is data the app or user attaches to the chat,
// so it is read-only: this file never writes. Creating and deleting stay tools.
const URI_PREFIX = "note://";

// One registration serves every note: note://{id}. The list callback is what
// makes resources/list show the actual notes, built from the KV metadata so it
// never reads each note's text.
export function registerResources(server: McpServer): void {
  server.registerResource(
    "note",
    new ResourceTemplate(`${URI_PREFIX}{id}`, {
      list: async () => {
        // The first 100 notes. A resources/list handler does not receive the
        // client's cursor here, so deeper pages stay with the list_notes tool.
        const page = await env.NOTES.list<NoteMeta>({ prefix: KEY_PREFIX, limit: 100 });
        return {
          resources: page.keys.flatMap((k) =>
            k.metadata
              ? [
                  {
                    uri: `${URI_PREFIX}${k.metadata.id}`,
                    name: k.metadata.title,
                    description: `A ${k.metadata.category} note, created ${k.metadata.createdAt}.`,
                    mimeType: "text/plain",
                  },
                ]
              : [],
          ),
        };
      },
    }),
    {
      title: "Stockroom note",
      description: "One saved note. The text is the note's title, category and body.",
      mimeType: "text/plain",
    },
    async (uri, variables) => {
      const id = Array.isArray(variables.id) ? variables.id[0] : variables.id;
      // A URI is an address, not a permission: check the shape before touching KV.
      if (!id || !NOTE_ID.test(id)) throw new ResourceNotFoundError(uri.href);
      const note = await env.NOTES.get<Note>(KEY_PREFIX + id, "json");
      if (!note) throw new ResourceNotFoundError(uri.href);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "text/plain",
            text: `${note.title} [${note.category}]\n\n${note.body}`,
          },
        ],
      };
    },
  );
}
