import { test } from "node:test";
import assert from "node:assert/strict";
import { PLAY_PRODUCT, playAccountId, playTokenFingerprint, validatePlayPurchase, verifyPlayPurchase } from "../billing/googlePlayVerification";

const options = { userId: "user-a", accountSecret: "test-only-secret-abcdefghijklmnopqrstuvwxyz", purchaseToken: "test-token/+=", now: new Date("2026-11-28T12:00:00Z") };
function purchase() {
  return {
    obfuscatedExternalAccountId: playAccountId(options.userId, options.accountSecret),
    orderId: "GPA.test",
    purchaseCompletionTime: "2026-11-28T11:00:00Z",
    purchaseStateContext: { purchaseState: "PURCHASED" },
    productLineItem: [{ productId: PLAY_PRODUCT, productOfferDetails: { quantity: 1, refundableQuantity: 1, consumptionState: "CONSUMPTION_STATE_YET_TO_BE_CONSUMED" } }],
  };
}

test("account id is stable, opaque and unique to the account", () => {
  assert.match(playAccountId(options.userId, options.accountSecret), /^[a-f0-9]{64}$/);
  assert.notEqual(playAccountId("user-b", options.accountSecret), playAccountId(options.userId, options.accountSecret));
  assert.throws(() => playAccountId("user-a", "short"));
  assert.throws(() => playTokenFingerprint("bad token"));
});

test("verified purchase exposes only fingerprint and metadata, not purchase token", () => {
  assert.deepEqual(validatePlayPurchase(purchase(), options), {
    status: "purchased", orderId: "GPA.test", completedAt: new Date("2026-11-28T11:00:00Z"),
    consumed: false, fingerprint: playTokenFingerprint(options.purchaseToken),
  });
});

test("pending and cancelled purchases cannot grant rights", () => {
  for (const state of ["PENDING", "CANCELLED"]) {
    assert.equal(validatePlayPurchase({ ...purchase(), purchaseStateContext: { purchaseState: state } }, options).status, state.toLowerCase());
  }
});

test("rejects wrong account, invalid product, multi-quantity, refunds, unknown state and malformed data", () => {
  const row = purchase();
  const line = row.productLineItem[0];
  for (const value of [
    null, {}, { ...row, obfuscatedExternalAccountId: "wrong" }, { ...row, obfuscatedExternalAccountId: undefined },
    { ...row, productLineItem: [] }, { ...row, productLineItem: [line, line] },
    { ...row, productLineItem: [{ ...line, productId: "wrong" }] },
    { ...row, productLineItem: [{ ...line, productOfferDetails: { ...line.productOfferDetails, quantity: 2 } }] },
    { ...row, productLineItem: [{ ...line, productOfferDetails: { ...line.productOfferDetails, refundableQuantity: 0 } }] },
    { ...row, purchaseStateContext: { purchaseState: "UNKNOWN" } },
    { ...row, purchaseCompletionTime: "invalid" }, { ...row, purchaseCompletionTime: "2030-01-01T00:00:00Z" },
    { ...row, orderId: "" },
  ]) assert.equal(validatePlayPurchase(value, options).status, "rejected");
});

test("test purchase is rejected by default and consumed state is explicit", () => {
  const row = purchase();
  assert.equal(validatePlayPurchase({ ...row, testPurchaseContext: { fopType: "TEST" } }, options).status, "rejected");
  const line = row.productLineItem[0];
  const result = validatePlayPurchase({ ...row, productLineItem: [{ ...line, productOfferDetails: { ...line.productOfferDetails, consumptionState: "CONSUMPTION_STATE_CONSUMED" } }] }, options);
  assert.equal(result.status, "purchased");
  assert.ok(result.status === "purchased" && result.consumed);
});

test("queries the fixed Google package, encodes token, and rejects redirects", async () => {
  const request: typeof fetch = async (url, init) => {
    assert.equal(url, "https://androidpublisher.googleapis.com/androidpublisher/v3/applications/com.obaflix/purchases/productsv2/tokens/test-token%2F%2B%3D");
    assert.equal(init?.redirect, "error");
    assert.equal(init?.method, "GET");
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer mock-access");
    return Response.json(purchase());
  };
  assert.equal((await verifyPlayPurchase(options, async () => "mock-access", request)).status, "purchased");
});

test("API failures and bad credentials fail closed without leaking details", async () => {
  for (const status of [400, 404, 401, 403, 429, 500]) {
    const result = await verifyPlayPurchase(options, async () => "mock-access", async () => new Response(null, { status }));
    assert.equal(result.status, [400, 404].includes(status) ? "rejected" : "unavailable");
  }
  assert.equal((await verifyPlayPurchase(options, async () => { throw new Error("secret"); })).status, "unavailable");
});
