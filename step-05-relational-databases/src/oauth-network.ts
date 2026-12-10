// The network door Better Auth uses to download a client's Client ID Metadata
// Document (CIMD): a small JSON file at an https URL that the client owns.
//
// Fetching a URL a stranger chose is risky (SSRF: tricking us into calling
// something internal). Better Auth's own Node transport pins DNS answers, but
// it needs node:dns and node:https. On Workers the platform already refuses to
// connect to private and loopback addresses, so here we add the checks we can
// make on the URL and the reply: https on the standard port, no IP literals,
// no credentials, no redirects, a short timeout and a size cap.
const MAX_BYTES = 64 * 1024;
const TIMEOUT_MS = 5_000;

// A redirect could send us somewhere we never checked, so these are refused.
// 304 Not Modified is NOT a redirect: it is the normal answer when Better Auth
// revalidates a cached document with If-None-Match, so it passes through.
const REFUSED_REDIRECTS = new Set([301, 302, 303, 307, 308]);

function assertAllowedUrl(raw: string): URL {
  const url = new URL(raw);
  if (url.protocol !== "https:") throw new Error("Metadata URLs must use https.");
  if (url.port && url.port !== "443") throw new Error("Metadata URLs must use the standard https port.");
  if (url.username || url.password) throw new Error("Metadata URLs cannot carry credentials.");
  const host = url.hostname;
  // An IPv4 or IPv6 literal, or a name that never leaves this machine.
  if (/^[\d.]+$/.test(host) || host.includes(":") || host === "localhost" || host.endsWith(".local")) {
    throw new Error("Metadata URLs must use a public host name.");
  }
  return url;
}

// Reads at most MAX_BYTES, so a server that lies about (or hides) its length
// cannot make the Worker buffer an unbounded body.
async function readCapped(response: Response): Promise<Uint8Array<ArrayBuffer>> {
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array(0);
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BYTES) {
      await reader.cancel();
      throw new Error("Metadata document is too large.");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

export async function fetchClientMetadataResource(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const raw = input instanceof Request ? input.url : input.toString();
  const url = assertAllowedUrl(raw);
  // Keep the caller's conditional headers (If-None-Match, If-Modified-Since).
  const headers = new Headers(input instanceof Request ? input.headers : undefined);
  new Headers(init?.headers).forEach((value, name) => headers.set(name, value));

  const response = await fetch(url, {
    method: "GET",
    headers,
    redirect: "manual", // never follow; the check below refuses what comes back
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  if (REFUSED_REDIRECTS.has(response.status)) {
    await response.body?.cancel();
    throw new Error(`Metadata URL answered with a redirect (${response.status}); redirects are not followed.`);
  }
  // 304 has no body, and the Response constructor rejects a body on it.
  if (response.status === 304) return new Response(null, { status: 304, headers: response.headers });

  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared > MAX_BYTES) throw new Error("Metadata document is too large.");
  const body = await readCapped(response);
  // The body is already decoded, so a copied content-encoding or length would lie.
  const outHeaders = new Headers(response.headers);
  outHeaders.delete("content-encoding");
  outHeaders.delete("content-length");
  return new Response(body, { status: response.status, headers: outHeaders });
}
