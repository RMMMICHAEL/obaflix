import { createSign } from "node:crypto";
import { PLAY_PACKAGE, PLAY_PRODUCT, playTokenFingerprint } from "./googlePlayVerification";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/androidpublisher";
const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** Service-account OAuth, server only. Never returns/logs the signing key or token response. */
export function createPlayAccessTokenProvider(
  credentials: { clientEmail: string; privateKey: string },
  request: typeof fetch = fetch,
  now: () => number = Date.now,
): () => Promise<string> {
  let cached: { value: string; expires: number } | undefined;
  let inFlight: Promise<string> | undefined;
  return async () => {
    if (cached && now() + 60_000 < cached.expires) return cached.value;
    if (inFlight) return inFlight;
    inFlight = (async () => {
      try {
        const started = now();
        const iat = Math.floor(started / 1000);
        const claims = b64({ iss: credentials.clientEmail, scope: SCOPE, aud: TOKEN_URL, iat, exp: iat + 3600 });
        const unsigned = b64({ alg: "RS256", typ: "JWT" }) + "." + claims;
        const signature = createSign("RSA-SHA256").update(unsigned).end().sign(credentials.privateKey, "base64url");
        const response = await request(TOKEN_URL, {
          method: "POST", redirect: "error", cache: "no-store",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: unsigned + "." + signature }),
          signal: AbortSignal.timeout(10000),
        });
        if (!response.ok) throw new Error("oauth_failed");
        const data = await response.json();
        if (typeof data.access_token !== "string" || !data.access_token || /\s/.test(data.access_token) ||
            String(data.token_type).toLowerCase() !== "bearer" || !Number.isFinite(data.expires_in) ||
            data.expires_in <= 60 || data.expires_in > 3600) throw new Error("oauth_failed");
        cached = { value: data.access_token, expires: started + data.expires_in * 1000 };
        return cached.value;
      } catch {
        throw new Error("play_oauth_unavailable");
      }
    })();
    try { return await inFlight; } finally { inFlight = undefined; }
  };
}

/** Internal transport only. Caller must prove a durable, matching grant before invoking. */
export async function consumePlayPurchase(
  token: string, getAccessToken: () => Promise<string>, request: typeof fetch = fetch,
): Promise<"consumed" | "retry"> {
  try {
    playTokenFingerprint(token);
    const access = await getAccessToken();
    if (!access || /\s/.test(access)) return "retry";
    const url = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications/" +
      PLAY_PACKAGE + "/purchases/products/" + PLAY_PRODUCT + "/tokens/" + encodeURIComponent(token) + ":consume";
    const response = await request(url, {
      method: "POST", redirect: "error", cache: "no-store",
      headers: { Authorization: "Bearer " + access },
      signal: AbortSignal.timeout(10000),
    });
    return response.ok ? "consumed" : "retry";
  } catch { return "retry"; }
}
