import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchClientMetadataResource } from "../src/oauth-network";

// The CIMD fetcher downloads a document from a URL a stranger chose. These tests
// replace the network with a fake and check what the fetcher accepts and refuses.
const URL_OK = "https://client.example.com/oauth/metadata.json";

function fakeNetwork(reply: () => Response) {
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => reply());
  return spy;
}

afterEach(() => vi.restoreAllMocks());

describe("redirects are refused", () => {
  for (const status of [301, 302, 303, 307, 308]) {
    it(`${status} is refused`, async () => {
      fakeNetwork(() => new Response(null, { status, headers: { location: "https://elsewhere.example.net/" } }));
      await expect(fetchClientMetadataResource(URL_OK)).rejects.toThrow(/redirect/i);
    });
  }

  it("never asks fetch to follow a redirect on its own", async () => {
    const spy = fakeNetwork(() => Response.json({ client_name: "x" }));
    await fetchClientMetadataResource(URL_OK);
    expect(spy.mock.calls[0]?.[1]).toMatchObject({ redirect: "manual", method: "GET" });
  });
});

describe("304 Not Modified is let through", () => {
  it("returns the 304 with its headers and no body", async () => {
    fakeNetwork(() => new Response(null, { status: 304, headers: { etag: '"v1"', "cache-control": "max-age=60" } }));
    const res = await fetchClientMetadataResource(URL_OK, { headers: { "if-none-match": '"v1"' } });
    expect(res.status).toBe(304);
    expect(res.headers.get("etag")).toBe('"v1"');
    expect(res.body).toBeNull();
  });

  it("passes If-None-Match on to the client's server", async () => {
    const spy = fakeNetwork(() => new Response(null, { status: 304 }));
    await fetchClientMetadataResource(URL_OK, { headers: { "if-none-match": '"v1"' } });
    const sent = new Headers((spy.mock.calls[0]?.[1] as RequestInit).headers);
    expect(sent.get("if-none-match")).toBe('"v1"');
  });

  it("a 200 returns the document and its ETag", async () => {
    fakeNetwork(() => Response.json({ client_name: "Test" }, { headers: { etag: '"v2"' } }));
    const res = await fetchClientMetadataResource(URL_OK);
    expect(res.status).toBe(200);
    expect(res.headers.get("etag")).toBe('"v2"');
    expect(await res.json()).toEqual({ client_name: "Test" });
  });
});

describe("other limits", () => {
  it("refuses a body over 64 KB, even without a content-length", async () => {
    fakeNetwork(() => new Response("x".repeat(70 * 1024)));
    await expect(fetchClientMetadataResource(URL_OK)).rejects.toThrow(/too large/i);
  });

  for (const bad of [
    "http://client.example.com/m.json",
    "https://127.0.0.1/m.json",
    "https://169.254.169.254/latest/meta-data",
    "https://[::1]/m.json",
    "https://localhost/m.json",
    "https://intranet.local/m.json",
    "https://user:pass@client.example.com/m.json",
    "https://client.example.com:8443/m.json",
  ]) {
    it(`refuses ${bad} without calling the network`, async () => {
      const spy = fakeNetwork(() => Response.json({}));
      await expect(fetchClientMetadataResource(bad)).rejects.toThrow();
      expect(spy).not.toHaveBeenCalled();
    });
  }
});
