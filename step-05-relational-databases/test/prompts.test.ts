import { beforeAll, describe, expect, it } from "vitest";
import { rpc, useToken } from "./rpc";
import { tokenFor } from "./session";

// Every request needs a real signed-in user, so each file signs one up first.
beforeAll(async () => useToken(await tokenFor("prompts@example.com")));

describe("summarize_notes prompt", () => {
  it("prompts/list offers summarize_notes with an optional tag", async () => {
    const r = await rpc("prompts/list", {}, 1);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const p = r.body.result.prompts.find((x: { name: string }) => x.name === "summarize_notes");
    expect(p, JSON.stringify(r.body)).toBeDefined();
    const tag = p.arguments.find((a: { name: string }) => a.name === "tag");
    expect(tag).toBeDefined();
    expect(tag.required).toBeFalsy();
  });

  it("prompts/get without a tag covers all notes and names the tools", async () => {
    const r = await rpc("prompts/get", { name: "summarize_notes", arguments: {} }, 2, "summarize_notes");
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const m = r.body.result.messages[0];
    expect(m.role).toBe("user");
    expect(m.content.text).toContain("all of my saved notes");
    expect(m.content.text).toContain("list_notes");
    expect(m.content.text).toContain("get_note");
  });

  it("prompts/get with a tag narrows the request to that category", async () => {
    const r = await rpc(
      "prompts/get",
      { name: "summarize_notes", arguments: { tag: "supplier" } },
      3,
      "summarize_notes",
    );
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.result.messages[0].content.text).toContain("'supplier'");
  });

  it("prompts/get rejects a tag that is not a note category", async () => {
    const r = await rpc(
      "prompts/get",
      { name: "summarize_notes", arguments: { tag: "random" } },
      4,
      "summarize_notes",
    );
    expect(r.body.error, JSON.stringify(r.body)).toBeDefined();
  });
});
