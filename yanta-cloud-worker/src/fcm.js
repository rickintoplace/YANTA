// Push to the Android app through Firebase Cloud Messaging.
//
// Google reads what passes through here, so a message only says that
// something arrived and of which kind: no names, no addresses, no content.
// The app has its own texts for that and fetches the rest sealed.

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
const PREFIX = "fcm:";

const b64url = (data) => {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

/** The app's token as it is stored in push_subscriptions.endpoint, or ''. */
export const fcmEndpoint = (token) =>
  /^[A-Za-z0-9_:-]{100,400}$/.test(String(token || "")) ? PREFIX + token : "";
export const isFcmEndpoint = (endpoint) => String(endpoint || "").startsWith(PREFIX);

// One access token per isolate; Google issues them for an hour.
let access = null;

async function accessToken(account) {
  if (access && access.until > Date.now() && access.email === account.client_email) return access.token;

  const iat = Math.floor(Date.now() / 1000);
  const unsigned = [
    { alg: "RS256", typ: "JWT" },
    { iss: account.client_email, scope: SCOPE, aud: TOKEN_URL, iat, exp: iat + 3600 },
  ].map((part) => b64url(JSON.stringify(part))).join(".");
  const der = Uint8Array.from(atob(account.private_key.replace(/-----[^-]+-----|\s/g, "")), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));

  const res = await fetch(TOKEN_URL, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: unsigned + "." + b64url(signature),
    }),
  });
  if (!res.ok) throw new Error("fcm_auth_" + res.status);
  access = { token: (await res.json()).access_token, email: account.client_email, until: Date.now() + 55 * 60_000 };
  return access.token;
}

/** → { ok, status } or { ok: false, reason }; reason "gone": forget this device. */
export async function sendFcm(env, endpoint, { kind, type }, ttl) {
  if (!env.FCM_SERVICE_ACCOUNT) return { ok: false, reason: "no_fcm" };
  const account = JSON.parse(env.FCM_SERVICE_ACCOUNT);

  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`, {
    method: "POST",
    headers: { Authorization: "Bearer " + (await accessToken(account)), "Content-Type": "application/json" },
    body: JSON.stringify({
      message: {
        token: endpoint.slice(PREFIX.length),
        data: { kind: String(kind || ""), type: String(type || "") },
        android: { priority: "HIGH", ttl: ttl + "s" },
      },
    }),
  });

  // 404 is UNREGISTERED: the app was removed or has a new token.
  if (res.status === 404) return { ok: false, reason: "gone" };
  if (res.status === 401) access = null;
  return { ok: res.ok, status: res.status };
}
