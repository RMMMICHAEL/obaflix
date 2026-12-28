import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { createPlayAccessTokenProvider, consumePlayPurchase } from "../billing/googlePlayPublisher";

test("signs scoped OAuth assertion, coalesces concurrent requests, caches then refreshes", async () => {
  const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const privateKey = keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  let calls = 0;
  let now = 1780000000000;
  const request: typeof fetch = async (url, init) => {
    calls++;
    assert.equal(url, "https://oauth2.googleapis.com/token");
    assert.equal(init?.redirect, "error");
    const form = new URLSearchParams(String(init?.body));
    const assertion = form.get("assertion")!;
    const [header, payload, sig] = assertion.split(".");
    assert.equal(JSON.parse(Buffer.from(header, "base64url").toString()).alg, "RS256");
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
    assert.equal(claims.scope, "https://www.googleapis.com/auth/androidpublisher");
    assert.equal(claims.aud, url);
    assert.equal(claims.iss, "test@example.invalid");
    assert.equal(claims.exp - claims.iat, 3600);
    assert.ok(verify("RSA-SHA256", Buffer.from(header + "." + payload), keys.publicKey, Buffer.from(sig, "base64url")));
    return Response.json({ access_token: "mock-token", token_type: "Bearer", expires_in: 3600 });
  };
  const get = createPlayAccessTokenProvider({ clientEmail: "test@example.invalid", privateKey }, request, () => now);
  assert.deepEqual(await Promise.all([get(), get()]), ["mock-token", "mock-token"]);
  assert.equal(await get(), "mock-token");
  assert.equal(calls, 1);
  now += 3600000;
  assert.equal(await get(), "mock-token");
  assert.equal(calls, 2);
});

test("OAuth errors never expose credentials", async () => {
  const get = createPlayAccessTokenProvider({ clientEmail: "test", privateKey: "secret" });
  await assert.rejects(get(), { message: "play_oauth_unavailable" });
});

test("consumes only the fixed product endpoint, and retries failures", async () => {
  const request: typeof fetch = async (url, init) => {
    assert.equal(url, "https://androidpublisher.googleapis.com/androidpublisher/v3/applications/com.obaflix/purchases/products/obaflix_premium_30d/tokens/test%2Ftoken:consume");
    assert.equal(init?.method, "POST");
    assert.equal(init?.redirect, "error");
    return new Response(null, { status: 204 });
  };
  assert.equal(await consumePlayPurchase("test/token", async () => "mock", request), "consumed");
  assert.equal(await consumePlayPurchase("test/token", async () => "mock", async () => new Response(null, { status: 409 })), "retry");
  assert.equal(await consumePlayPurchase("invalid token", async () => "mock", request), "retry");
});
