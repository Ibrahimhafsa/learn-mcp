import { beforeAll, describe, expect, it } from "vitest";
import { callTool } from "./call-tool";
import { useToken } from "./rpc";
import { tokenFor } from "./session";

// Stateless-server check: 20 requests in flight at once, each creating a note
// with its own title. Every note must come back with its own text from KV, and
// all 20 must be listed. If a reply carried another request's data, or notes
// were kept in the Worker's memory, this would fail.
// Every request needs a real signed-in user, so each file signs one up first.
beforeAll(async () => useToken(await tokenFor("concurrency@example.com")));

describe("notes under concurrency", () => {
  it("keeps each of 20 concurrent notes separate and readable by ID", async () => {
    const created = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        callTool("create_note", { title: `Note ${i}`, body: `Body ${i}` }, i + 1),
      ),
    );
    const ids = created.map((r, i) => {
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body.id).toBe(i + 1);
      expect(r.body.result.isError).not.toBe(true);
      return r.body.result.structuredContent.id as string;
    });
    expect(new Set(ids).size).toBe(20);

    const read = await Promise.all(ids.map((id, i) => callTool("get_note", { id }, 100 + i)));
    read.forEach((r, i) => {
      expect(r.body.result.isError).not.toBe(true);
      expect(r.body.result.structuredContent).toMatchObject({
        id: ids[i],
        title: `Note ${i}`,
        body: `Body ${i}`,
        category: "general",
      });
    });

    const list = await callTool("list_notes", { limit: 50 }, 200);
    const listed = (list.body.result.structuredContent.notes as { id: string }[]).map((n) => n.id);
    expect(listed.sort()).toEqual([...ids].sort());
  });

  it("deletes a note and then reports it missing", async () => {
    const made = await callTool("create_note", { title: "Temp", body: "Delete me" }, 1);
    const id = made.body.result.structuredContent.id as string;

    const del = await callTool("delete_note", { id }, 2);
    expect(del.body.result.structuredContent).toEqual({ id, deleted: true });

    const again = await callTool("get_note", { id }, 3);
    expect(again.body.result.isError).toBe(true);
    expect(again.body.result.content[0].text).toContain("list_notes");
  });
});
