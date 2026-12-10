import { beforeAll, describe, expect, it } from "vitest";
import { callTool } from "./call-tool";
import { rpc, useToken } from "./rpc";
import { tokenFor } from "./session";

// Calls the server the way a client does: create a note with the tool, then
// find and read it as a resource.
async function createNote(title: string, body: string, id: number) {
  const r = await callTool("create_note", { title, body, category: "customer" }, id);
  expect(r.body.error, JSON.stringify(r.body)).toBeUndefined();
  return r.body.result.structuredContent.id as string;
}

// Every request needs a real signed-in user, so each file signs one up first.
beforeAll(async () => useToken(await tokenFor("resources@example.com")));

describe("note resources", () => {
  it("resources/list shows a created note as note://{id}", async () => {
    const id = await createNote("Call with Ali", "Wants a price list on Friday.", 1);
    const r = await rpc("resources/list", {}, 2);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const found = r.body.result.resources.find((x: { uri: string }) => x.uri === `note://${id}`);
    expect(found, JSON.stringify(r.body)).toBeDefined();
    expect(found.name).toBe("Call with Ali");
    // The list is for choosing: it must not carry the note text.
    expect(JSON.stringify(found)).not.toContain("price list");
  });

  it("resources/list does not show a deleted note", async () => {
    const id = await createNote("Temporary", "Gone soon.", 3);
    await callTool("delete_note", { id }, 4);
    const r = await rpc("resources/list", {}, 5);
    const uris = r.body.result.resources.map((x: { uri: string }) => x.uri);
    expect(uris).not.toContain(`note://${id}`);
  });

  it("resources/templates/list advertises note://{id}", async () => {
    const r = await rpc("resources/templates/list", {}, 6);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.result.resourceTemplates[0].uriTemplate).toBe("note://{id}");
  });

  it("resources/read returns the note text", async () => {
    const id = await createNote("Supplier call", "Quetta Dry Fruits ships on Monday.", 7);
    const r = await rpc("resources/read", { uri: `note://${id}` }, 8, `note://${id}`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const c = r.body.result.contents[0];
    expect(c.uri).toBe(`note://${id}`);
    expect(c.text).toContain("Supplier call");
    expect(c.text).toContain("Quetta Dry Fruits ships on Monday.");
  });

  it("resources/read of a missing note is a protocol error that names the URI", async () => {
    const uri = "note://note_000000000000";
    const r = await rpc("resources/read", { uri }, 9, uri);
    expect(r.body.result, JSON.stringify(r.body)).toBeUndefined();
    expect(r.body.error, JSON.stringify(r.body)).toBeDefined();
    expect(JSON.stringify(r.body.error)).toContain(uri);
  });

  it("resources/read of a malformed ID is refused without reading KV", async () => {
    const uri = "note://not-an-id";
    const r = await rpc("resources/read", { uri }, 10, uri);
    expect(r.body.error, JSON.stringify(r.body)).toBeDefined();
  });
});
