import { test } from "node:test";
import assert from "node:assert/strict";
import { reconcileVoidedPlayPurchases, revokeVoidedPlayPurchase } from "../billing/googlePlayRevocation";

test("revokes only a matching Play order and grant, and is idempotent", async () => {
  const order = { id: "p", userId: "u", provedor: "google_play", planoId: "seja-premium", status: "PAGO",
    assinatura: { id: "a", userId: "u", planoId: "seja-premium", status: "ATIVA" } };
  let invalidations = 0;
  const tx = {
    pedidoPagamento: { findUnique: async () => order, update: async () => { order.status = "ESTORNADO"; } },
    assinatura: { update: async () => { order.assinatura.status = "CANCELADA"; } },
  };
  const deps = {
    prisma: { $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx) } as unknown as NonNullable<Parameters<typeof revokeVoidedPlayPurchase>[1]>["prisma"],
    invalidar: async () => { invalidations++; },
  };
  assert.equal(await revokeVoidedPlayPurchase("token", deps), "revoked");
  assert.equal(order.status, "ESTORNADO");
  assert.equal(order.assinatura.status, "CANCELADA");
  assert.equal(await revokeVoidedPlayPurchase("token", deps), "already_revoked");
  assert.equal(invalidations, 2);
  order.provedor = "blackcat";
  assert.equal(await revokeVoidedPlayPurchase("token", deps), "conflict");
});

test("scans all pages of authenticated voided purchases without leaking tokens", async () => {
  const tokens: string[] = [];
  let count = 0;
  const result = await reconcileVoidedPlayPurchases(async () => "mock", async token => {
    tokens.push(token); return "revoked";
  }, async (url, init) => {
    assert.equal(init?.redirect, "error");
    const parsed = new URL(String(url));
    assert.equal(parsed.hostname, "androidpublisher.googleapis.com");
    assert.equal(parsed.searchParams.get("type"), "0");
    count++;
    if (count === 1) return Response.json({ voidedPurchases: [{ purchaseToken: "t1" }], tokenPagination: { nextPageToken: "page2" } });
    assert.equal(parsed.searchParams.get("token"), "page2");
    return Response.json({ voidedPurchases: [{ purchaseToken: "t2" }] });
  });
  assert.deepEqual(tokens, ["t1", "t2"]);
  assert.deepEqual(result, { status: "complete", checked: 2, revoked: 2, pages: 2 });
});

test("partial scan, failed revocation, malformed data and repeated cursors cannot be reported as complete", async () => {
  const page = () => Response.json({ voidedPurchases: [{ purchaseToken: "t" }], tokenPagination: { nextPageToken: "same" } });
  assert.equal((await reconcileVoidedPlayPurchases(async () => "mock", async () => "revoked", async () => page(), 1)).status, "retry");
  assert.equal((await reconcileVoidedPlayPurchases(async () => "mock", async () => "retry", async () => page())).status, "retry");
  assert.equal((await reconcileVoidedPlayPurchases(async () => "mock", async () => "revoked", async () => page())).status, "retry");
  assert.equal((await reconcileVoidedPlayPurchases(async () => "mock", async () => "revoked", async () => Response.json({ voidedPurchases: [{ purchaseToken: "" }] }))).status, "retry");
});
