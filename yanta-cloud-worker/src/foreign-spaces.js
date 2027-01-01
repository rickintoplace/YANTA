// Shares opened from another YANTA server.
//
// Somebody who hosts YANTA themselves joins a share on this server with its
// link. Their app runs on another origin, which the API otherwise refuses.
// It may do exactly what the link allows: read the share and its encrypted
// objects, and write them with the write token. Nothing here depends on who
// asks, so cookies are neither accepted nor looked at.

const SPACE = /^\/api\/spaces\/[^/]+$/;
const STORAGE = /^\/api\/spaces\/[^/]+\/storage\/(index|list|stat|object)$/;

const METHODS = (path) => (SPACE.test(path) ? ["GET"] : STORAGE.test(path) ? ["GET", "PUT", "DELETE"] : []);

/** What a page on any origin may ask for, by path and method. */
export function openToAllOrigins(req, path) {
  const method = req.method === "OPTIONS" ? req.headers.get("access-control-request-method") : req.method;
  return METHODS(path).includes(method);
}

export const openCorsHeaders = (path) => ({
  "access-control-allow-origin": "*",
  "access-control-allow-methods": METHODS(path).join(","),
  "access-control-allow-headers": "content-type,x-yanta-space-read-token,x-yanta-space-write-token",
  "access-control-expose-headers": "retry-after",
  "access-control-max-age": "86400"
});

/** The same request from nobody in particular. */
export function anonymousRequest(req) {
  const headers = new Headers(req.headers);
  headers.delete("cookie");
  return new Request(req, { headers });
}

/*
  The relay also refuses other origins, or any site could use it for free.
  Whoever may open a share gets this address along with it; the signature
  says the relay may be used from wherever they are.
*/
const ticketFor = (spaceId) => "relay:" + spaceId;

export async function relayAddress(url, spaceId, sign) {
  const relay = new URL("/relay", url);
  relay.protocol = url.protocol === "http:" ? "ws:" : "wss:";
  relay.search = new URLSearchParams({ space: spaceId, ticket: await sign(ticketFor(spaceId)) });
  return relay.href;
}

export async function hasRelayTicket(url, sign) {
  const spaceId = url.searchParams.get("space");
  const ticket = url.searchParams.get("ticket");
  return !!spaceId && !!ticket && ticket === (await sign(ticketFor(spaceId)));
}
