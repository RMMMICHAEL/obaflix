import { test } from "node:test";
import assert from "node:assert/strict";
import { PLAY_PRODUCT, playTokenFingerprint } from "../billing/googlePlayVerification";
import { fulfillPlayPurchase, validatePlayOrder, checkPlayOrder } from "../billing/googlePlayFulfillment";

const token = "mock/token";
const purchase = { status: "purchased" as const, orderId: "GPA.mock", fingerprint: playTokenFingerprint(token), completedAt: new Date("2026-11-28T00:00:00Z"), consumed: false };
const end = new Date("2026-12-28T00:00:00Z");
function order() {
  const total = { currencyCode: "BRL", units: "10", nanos: 0 };
  return { orderId: purchase.orderId, purchaseToken: token, state: "PROCESSED", total, lineItems: [{ productId: PLAY_PRODUCT, total, oneTimePurchaseDetails: { quantity: 1 } }] };
}

test("order validates actual price and linked token, not a client amount", async () => {
  const good = order();
  assert.equal(validatePlayOrder(good, purchase, token), true);
  for (const invalid of [
    { ...good, state: "REFUNDED" }, { ...good, purchaseToken: "wrong" },
    { ...good, total: { currencyCode: "USD", units: "10" } },
    { ...good, total: { currencyCode: "BRL", units: "9" } },
    { ...good, lineItems: [{ ...good.lineItems[0], productId: "other" }] },
    { ...good, lineItems: [{ ...good.lineItems[0], oneTimePurchaseDetails: { quantity: 2 } }] },
  ]) assert.equal(validatePlayOrder(invalid, purchase, token), false);
  assert.equal(await checkPlayOrder(purchase, token, async () => "mock", async (url, init) => {
    assert.equal(url, "https://androidpublisher.googleapis.com/androidpublisher/v3/applications/com.obaflix/orders/GPA.mock");
    assert.equal(init?.redirect, "error");
    return Response.json(good);
  }), true);
});

test("fulfillment verifies then checks price then grants then consumes", async () => {
  const calls: string[] = [];
  const result = await fulfillPlayPurchase("user", token, {
    verify: async () => { calls.push("verify"); return purchase; },
    checkOrder: async () => { calls.push("order"); return true; },
    grant: async () => { calls.push("grant"); return { status: "granted", pedidoId: "p", terminaEm: end }; },
    consume: async () => { calls.push("consume"); return "consumed"; },
  });
  assert.deepEqual(calls, ["verify", "order", "grant", "consume"]);
  assert.deepEqual(result, { status: "fulfilled", terminaEm: end });
});

test("pending, invalid order or failed grant never consume", async () => {
  const ports: Parameters<typeof fulfillPlayPurchase>[2] = {
    verify: async () => purchase, checkOrder: async () => true,
    grant: async () => ({ status: "conflict" }),
    consume: async () => { assert.fail("must not consume"); },
  };
  assert.equal((await fulfillPlayPurchase("user", token, ports)).status, "conflict");
  assert.equal((await fulfillPlayPurchase("user", token, { ...ports, verify: async () => ({ status: "pending" }) })).status, "pending");
  assert.equal((await fulfillPlayPurchase("user", token, { ...ports, checkOrder: async () => false })).status, "unavailable");
});

test("consume failure is retryable, already-consumed matching grant succeeds without consuming again", async () => {
  const ports: Parameters<typeof fulfillPlayPurchase>[2] = {
    verify: async () => purchase, checkOrder: async () => true,
    grant: async () => ({ status: "already_granted", pedidoId: "p", terminaEm: end }),
    consume: async () => "retry",
  };
  assert.equal((await fulfillPlayPurchase("user", token, ports)).status, "consume_retry");
  assert.equal((await fulfillPlayPurchase("user", token, { ...ports,
    verify: async () => ({ ...purchase, consumed: true }),
    consume: async () => { assert.fail("already consumed"); },
  })).status, "fulfilled");
});
