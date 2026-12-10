import { test } from "node:test";
import assert from "node:assert/strict";
import { createPlayCheckoutHandler } from "../billing/googlePlayCheckoutHandler";
type Ports = Parameters<typeof createPlayCheckoutHandler>[0];
const origin = "https://obaflix.vercel.app";
const end = new Date("2026-12-28T10:00:00Z");
const base: Ports = {
  ready: async () => true, origin, accountSecret: "test-only-long-secret-abcdefghijklmnopqrstuvwxyz",
  user: async () => ({ userId: "server-user", origem: "cookie" }),
  activeAccount: async () => true, rate: async () => ({ allowed: true }), ip: () => "mock",
  fulfill: async (user, token) => { assert.equal(user, "server-user"); assert.equal(token, "mock-token"); return { status: "fulfilled", terminaEm: end }; },
};
function request(method = "GET", body?: unknown, headerOrigin = origin) {
  return new Request(origin + "/api/billing/play", { method, headers: { Origin: headerOrigin, "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}
test("disabled checkout never authenticates or calls a provider", async () => {
  const handler = createPlayCheckoutHandler({ ...base, ready: async () => false, user: async () => assert.fail("not ready") });
  assert.equal((await handler(request())).status, 503);
  assert.equal((await handler(request("POST", { purchaseToken: "mock-token" }))).status, 503);
});
test("authenticated account receives only opaque ID and fixed product", async () => {
  const res = await createPlayCheckoutHandler(base)(request());
  const result = await res.json();
  assert.equal(result.productId, "obaflix_premium_30d");
  assert.match(result.obfuscatedAccountId, /^[a-f0-9]{64}$/);
  assert.ok(!JSON.stringify(result).includes("server-user"));
  assert.equal(res.headers.get("cache-control"), "private, no-store");
});
test("rejects cross-origin, unauthenticated, revoked, TV and rate limited requests", async () => {
  assert.equal((await createPlayCheckoutHandler(base)(request("GET", undefined, "https://other.invalid"))).status, 403);
  for (const overrides of [{ user: async () => null }, { activeAccount: async () => false }, { user: async () => ({ userId: "u", origem: "bearer" as const }) }]) {
    assert.equal((await createPlayCheckoutHandler({ ...base, ...overrides })(request())).status, 401);
  }
  assert.equal((await createPlayCheckoutHandler({ ...base, rate: async () => ({ allowed: false }) })(request())).status, 429);
  assert.equal((await createPlayCheckoutHandler({ ...base, rate: async () => { throw new Error("redis"); } })(request())).status, 503);
});
test("only accepts purchase token and uses server account; does not echo token", async () => {
  const handler = createPlayCheckoutHandler(base);
  const res = await handler(request("POST", { purchaseToken: "mock-token" }));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: "fulfilled", terminaEm: end.toISOString() });
  for (const body of [{ purchaseToken: "mock-token", userId: "other" }, { purchaseToken: "mock-token", price: 1 }, { purchaseToken: "bad token" }, { purchaseToken: "x".repeat(9000) }, null, []]) {
    assert.equal((await handler(request("POST", body))).status, 400);
  }
});
test("payment pending, conflict and consume retry remain distinct", async () => {
  for (const result of [{ status: "pending" } as const, { status: "conflict" } as const, { status: "consume_retry", terminaEm: end } as const]) {
    const res = await createPlayCheckoutHandler({ ...base, fulfill: async () => result })(request("POST", { purchaseToken: "mock-token" }));
    assert.equal((await res.json()).status, result.status);
  }
});
