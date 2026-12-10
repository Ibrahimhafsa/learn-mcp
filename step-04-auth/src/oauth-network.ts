// The network door Better Auth uses to download a client's Client ID Metadata
// Document (CIMD): a small JSON file at an https URL that the client owns.
//
// Fetching a URL a stranger chose is risky (SSRF: tricking us into calling
// something internal). Better Auth's own Node transport pins DNS answers, but
// it needs node:dns and node:https. On Workers the platform already refuses to
// connect to private and loopback addresses, so here we add the checks we can
// make on the URL itself: https only, no IP literals, no credentials, no
// redirects, a short timeout and a size cap.
const MAX_BYTES = 64 * 1024;
const TIMEOUT_MS = 5_000;

function assertAllowedUrl(raw: string): URL {
  const url = new URL(raw);
  if (url.protocol !== "https:") throw new Error("Metadata URLs must use https.");
  if (url.username || url.password) throw new Error("Metadata URLs cannot carry credentials.");
  const host = url.hostname;
  // An IPv4 or IPv6 literal, or a name that never leaves this machine.
  if (/^[\d.]+$/.test(host) || host.includes(":") || host === "localhost" || host.endsWith(".local")) {
    throw new Error("Metadata URLs must use a public host name.");
  }
  return url;
}

export async function fetchClientMetadataResource(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const raw = input instanceof Request ? input.url : input.toString();
  const url = assertAllowedUrl(raw);
  const response = await fetch(url, {
    ...init,
    method: "GET",
    redirect: "manual", // a redirect could lead somewhere we never checked
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared > MAX_BYTES) throw new Error("Metadata document is too large.");
  // Cap the body even when the server does not declare its length.
  const body = await response.arrayBuffer();
  if (body.byteLength > MAX_BYTES) throw new Error("Metadata document is too large.");
  return new Response(body, { status: response.status, headers: response.headers });
}
