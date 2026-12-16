import { test } from "node:test";
import assert from "node:assert/strict";
import { reportExternalSale, reportExternalRefund, type ExternalSale } from "../billing/googlePlayExternalReporting";

const sale: ExternalSale = { id: "blackcat-p-opaque-1", externalTransactionToken: "choice-token", paidAt: new Date("2026-11-28T10:00:00Z"), preTaxCents: 900, taxCents: 100, region: "BR" };
const now = new Date("2026-11-28T11:00:00Z");
const money = (priceMicros: string) => ({ currency: "BRL", priceMicros });
const response = (refunded = false) => ({
  packageName: "com.obaflix", externalTransactionId: sale.id,
  transactionTime: sale.paidAt.toISOString(), oneTimeTransaction: {},
  originalPreTaxAmount: money("9000000"), originalTaxAmount: money("1000000"),
  currentPreTaxAmount: money(refunded ? "0" : "9000000"), currentTaxAmount: money(refunded ? "0" : "1000000"),
  transactionState: refunded ? "TRANSACTION_CANCELED" : "TRANSACTION_REPORTED",
  userTaxAddress: { regionCode: "BR" },
});
const ports = (request: typeof fetch) => ({ access: async () => "mock-access", request, now });

test("reports confirmed Pix with exact tax split and stable transaction ID", async () => {
  const result = await reportExternalSale(sale, ports(async (url, init) => {
    const parsed = new URL(String(url));
    assert.equal(parsed.hostname, "androidpublisher.googleapis.com");
    assert.equal(parsed.pathname, "/androidpublisher/v3/applications/com.obaflix/externalTransactions");
    assert.equal(parsed.searchParams.get("externalTransactionId"), sale.id);
    assert.equal(init?.method, "POST");
    assert.equal(init?.redirect, "error");
    assert.deepEqual(JSON.parse(String(init?.body)), {
      originalPreTaxAmount: money("9000000"), originalTaxAmount: money("1000000"),
      transactionTime: sale.paidAt.toISOString(),
      oneTimeTransaction: { externalTransactionToken: sale.externalTransactionToken },
      userTaxAddress: { regionCode: "BR" },
    });
    return Response.json(response());
  }));
  assert.equal(result, "reported");
});
test("duplicate or ambiguous creation reconciles using the same ID", async () => {
  for (const lost of [false, true]) {
    const methods: string[] = [];
    assert.equal(await reportExternalSale(sale, ports(async (url, init) => {
      methods.push(String(init?.method));
      if (init?.method === "POST") {
        if (lost) throw new Error("network");
        return new Response(null, { status: 409 });
      }
      assert.ok(String(url).endsWith("/externalTransactions/" + sale.id));
      return Response.json(response());
    })), "reported");
    assert.deepEqual(methods, ["POST", "GET"]);
  }
});
test("rejects invalid amount, unsafe ID, test purchase, wrong response and future payment", async () => {
  const noRequest: typeof fetch = async () => { assert.fail("must not send"); };
  for (const invalid of [{ ...sale, id: "a@b.com" }, { ...sale, taxCents: -1 }, { ...sale, taxCents: 101 }, { ...sale, paidAt: new Date("2030-01-01") }])
    assert.equal(await reportExternalSale(invalid, ports(noRequest)), "invalid");
  for (const r of [{ ...response(), packageName: "other" }, { ...response(), testPurchase: {} }, { ...response(), originalTaxAmount: money("0") }, { ...response(), externalTransactionId: "other" }])
    assert.equal(await reportExternalSale(sale, ports(async () => Response.json(r))), "conflict");
});
test("refund reports only after matching sale, and reconciles already refunded transaction", async () => {
  const methods: string[] = [];
  assert.equal(await reportExternalRefund(sale, now, ports(async (url, init) => {
    methods.push(String(init?.method));
    if (init?.method === "GET") return Response.json(response());
    assert.ok(String(url).endsWith(":refund"));
    assert.deepEqual(JSON.parse(String(init?.body)), { refundTime: now.toISOString(), fullRefund: {} });
    return Response.json(response(true));
  })), "refunded");
  assert.deepEqual(methods, ["GET", "POST"]);
  assert.equal(await reportExternalRefund(sale, now, ports(async (_, init) => {
    assert.equal(init?.method, "GET");
    return Response.json(response(true));
  })), "refunded");
});
