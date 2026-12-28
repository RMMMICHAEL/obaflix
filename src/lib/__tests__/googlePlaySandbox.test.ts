import { test } from "node:test";
import assert from "node:assert/strict";
import { playSandbox } from "../billing/googlePlaySandbox";
import { validatePlayPurchase, playAccountId } from "../billing/googlePlayVerification";
import { grantVerifiedPlayPurchase } from "../billing/googlePlayGrant";
const env = { VERCEL_ENV: "preview", OBAFLIX_AMBIENTE: "teste", OBAFLIX_PLAY_SANDBOX_ENABLED: "true", OBAFLIX_AMBIENTE_ID: "0c196890-3250-42cb-8926-cc2f2885a111", OBAFLIX_PLAY_SANDBOX_ACCOUNTS: "test-user", OBAFLIX_PLAY_SANDBOX_ORIGIN: "https://obaflix-preview.vercel.app", NEXTAUTH_URL: "https://obaflix-preview.vercel.app" };
test("sandbox requires explicit isolated preview and tester allowlist", () => {
  assert.equal(playSandbox(env)?.allowedAccounts.has("test-user"), true);
  for (const patch of [{ VERCEL_ENV: "production" }, { OBAFLIX_AMBIENTE: "producao" }, { OBAFLIX_AMBIENTE_ID: "bad" }, { OBAFLIX_PLAY_SANDBOX_ACCOUNTS: "" }, { OBAFLIX_PLAY_SANDBOX_ORIGIN: "https://obaflix.vercel.app" }, { NEXTAUTH_URL: "https://obaflix.vercel.app" }, { OBAFLIX_PLAY_SANDBOX_ENABLED: "false" }]) {
    assert.equal(playSandbox({ ...env, ...patch }), null);
  }
});
test("license purchases are accepted only in test mode; test mode refuses real purchases", () => {
  const opts = { userId: "test-user", accountSecret: "a".repeat(40), purchaseToken: "token", now: new Date("2026-11-28T12:00:00Z") };
  const payload = { obfuscatedExternalAccountId: playAccountId(opts.userId, opts.accountSecret), purchaseStateContext: { purchaseState: "PURCHASED" }, purchaseCompletionTime: "2026-11-28T11:00:00Z", orderId: "GPA.test", productLineItem: [{ productId: "obaflix_premium_30d", productOfferDetails: { quantity: 1, refundableQuantity: 1, consumptionState: "CONSUMPTION_STATE_YET_TO_BE_CONSUMED" } }] };
  assert.equal(validatePlayPurchase(payload, { ...opts, allowTestPurchase: true, requireTestPurchase: true }).status, "rejected");
  const licensed = { ...payload, testPurchaseContext: { fopType: "TEST" }, orderId: undefined };
  assert.equal(validatePlayPurchase(licensed, opts).status, "rejected");
  const result = validatePlayPurchase(licensed, { ...opts, allowTestPurchase: true, requireTestPurchase: true });
  assert.equal(result.status, "purchased");
  if (result.status === "purchased") {
    assert.equal(result.testPurchase, true);
    assert.match(result.orderId, /^license:/);
  }
});
test("grant rejects test purchase without isolated database marker configuration", async () => {
  const purchase = { status: "purchased" as const, orderId: "license:example", completedAt: new Date(), fingerprint: "a".repeat(64), consumed: false, testPurchase: true as const };
  assert.equal((await grantVerifiedPlayPurchase("test-user", purchase)).status, "rejected");
});

test("a test grant checks the exact database marker inside its transaction", async () => {
  const purchase = { status: "purchased" as const, orderId: "license:example", completedAt: new Date(), fingerprint: "a".repeat(64), consumed: false, testPurchase: true as const };
  let marked = false;
  let called = false;
  const tx = {
    $queryRaw: async (_parts: TemplateStringsArray, id: string) => {
      assert.equal(id, env.OBAFLIX_AMBIENTE_ID);
      return marked ? [{ id }] : [];
    },
    pedidoPagamento: { findUnique: async () => { called = true; return null; } },
    planoPreco: { findUnique: async () => null },
  };
  const deps = {
    prisma: { $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(tx) } as unknown as NonNullable<Parameters<typeof grantVerifiedPlayPurchase>[3]>["prisma"],
    invalidar: async () => { assert.fail("no grant"); },
  };
  assert.equal((await grantVerifiedPlayPurchase("test-user", purchase, new Date(), deps, env.OBAFLIX_AMBIENTE_ID)).status, "rejected");
  assert.equal(called, false);
  marked = true;
  assert.equal((await grantVerifiedPlayPurchase("test-user", purchase, new Date(), deps, env.OBAFLIX_AMBIENTE_ID)).status, "unavailable");
  assert.equal(called, true);
});
