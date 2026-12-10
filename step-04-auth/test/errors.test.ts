import { beforeAll, describe, expect, it } from "vitest";
import { callTool } from "./call-tool";
import { useToken } from "./rpc";
import { tokenFor } from "./session";

// Every failure must reach the model as a tool result with isError: true and
// text it can act on, never as a thrown error or a bare protocol failure that
// the model cannot read and fix.
function expectRecoverable(r: Awaited<ReturnType<typeof callTool>>, mentions: RegExp) {
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  expect(r.body.error, JSON.stringify(r.body)).toBeUndefined();
  expect(r.body.result.isError, JSON.stringify(r.body)).toBe(true);
  expect(r.body.result.content[0].text).toMatch(mentions);
}

// Every request needs a real signed-in user, so each file signs one up first.
beforeAll(async () => useToken(await tokenFor("errors@example.com")));

describe("recoverable errors", () => {
  it("get_note: a missing note says to call list_notes", async () => {
    expectRecoverable(await callTool("get_note", { id: "note_000000000000" }, 1), /list_notes/);
  });

  it("delete_note: a missing note says to call list_notes", async () => {
    expectRecoverable(await callTool("delete_note", { id: "note_000000000000" }, 2), /list_notes/);
  });

  it("get_note: a malformed ID is rejected with the expected format", async () => {
    expectRecoverable(await callTool("get_note", { id: "42" }, 3), /note_/);
  });

  it("create_note: a missing title is rejected and names the field", async () => {
    expectRecoverable(await callTool("create_note", { body: "No title" }, 4), /title/);
  });

  it("create_note: a blank title is rejected", async () => {
    expectRecoverable(await callTool("create_note", { title: "   ", body: "x" }, 5), /title/);
  });

  it("create_note: an unknown category is rejected and names the field", async () => {
    expectRecoverable(
      await callTool("create_note", { title: "T", body: "B", category: "random" }, 6),
      /category/,
    );
  });

  it("create_note: a body over 2000 characters is rejected", async () => {
    expectRecoverable(
      await callTool("create_note", { title: "T", body: "x".repeat(2001) }, 7),
      /body/,
    );
  });

  it("list_notes: a limit out of range is rejected", async () => {
    expectRecoverable(await callTool("list_notes", { limit: 500 }, 8), /limit/);
  });

  it("list_notes: a garbage cursor gives a clear, non-throwing answer", async () => {
    const r = await callTool("list_notes", { cursor: "not-a-real-cursor" }, 9);
    expect(r.status).toBe(200);
    expect(r.body.error, JSON.stringify(r.body)).toBeUndefined();
    // KV treats an unknown cursor as an empty page, so the text must not claim
    // there are no notes at all.
    expect(r.body.result.content[0].text).toContain("without a cursor");
  });
});
