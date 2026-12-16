import { test } from "node:test";
import assert from "node:assert/strict";
import { grantVerifiedPlayPurchase } from "../billing/googlePlayGrant";
import { confirmadorDoPedido } from "../billing/simulado";
import { PRECO_SEJA_PREMIUM } from "../billing/sejaPremium";

const now = new Date("2026-11-28T12:00:00Z");
const verified = { status: "purchased" as const, orderId: "GPA.test", fingerprint: "a".repeat(64), consumed: false, completedAt: now };
type Row = Record<string, any>;
function fixture() {
  let order: Row | null = null;
  let grant: Row | null = null;
  let invalidations = 0;
  let price: Row | null = { ...PRECO_SEJA_PREMIUM, planoId: "seja-premium", plano: { ativo: true, anunciosObrigatorios: false, cortesNivel: "nenhum" } };
  let open: Row[] = [];
  const tx = {
    pedidoPagamento: {
      findUnique: async () => order ? { ...order, assinatura: grant } : null,
      create: async ({ data }: { data: Row }) => { order = { ...data, id: "pedido-1" }; return order; },
    },
    planoPreco: { findUnique: async () => price },
    assinatura: {
      findMany: async () => open,
      create: async ({ data }: { data: Row }) => { grant = data; return data; },
    },
  };
  const deps = {
    prisma: { $transaction: async (fn: (tx: unknown) => Promise<unknown>, options: { isolationLevel: string }) => {
      assert.equal(options.isolationLevel, "Serializable");
      return fn(tx);
    } } as unknown as NonNullable<Parameters<typeof grantVerifiedPlayPurchase>[3]>["prisma"],
    invalidar: async () => { invalidations++; },
  };
  return { deps, state: () => ({ order, grant, invalidations }), setPrice: (p: Row | null) => { price = p; }, setOpen: (o: Row[]) => { open = o; } };
}

test("grants one 30-day entitlement, records provider and retries idempotently", async () => {
  const f = fixture();
  const result = await grantVerifiedPlayPurchase("u1", verified, now, f.deps);
  assert.equal(result.status, "granted");
  assert.equal(f.state().order?.provedor, "google_play");
  assert.equal(f.state().order?.valorCentavos, 1000);
  assert.equal(f.state().grant?.terminaEm.toISOString(), "2026-12-28T12:00:00.000Z");
  const retry = await grantVerifiedPlayPurchase("u1", { ...verified, consumed: true }, now, f.deps);
  assert.equal(retry.status, "already_granted");
  assert.equal(f.state().invalidations, 2);
  assert.equal((await grantVerifiedPlayPurchase("u2", verified, now, f.deps)).status, "conflict");
});

test("never grants an unknown consumed token or unavailable plan", async () => {
  const f = fixture();
  assert.equal((await grantVerifiedPlayPurchase("u1", { ...verified, consumed: true }, now, f.deps)).status, "rejected");
  f.setPrice(null);
  assert.equal((await grantVerifiedPlayPurchase("u1", verified, now, f.deps)).status, "unavailable");
  assert.equal(f.state().order, null);
});

test("does not overwrite another traditional plan, and extends existing Premium", async () => {
  const f = fixture();
  const end = new Date("2026-12-03T12:00:00Z");
  f.setOpen([{ planoId: "plus", terminaEm: end }]);
  assert.equal((await grantVerifiedPlayPurchase("u1", verified, now, f.deps)).status, "conflict");
  f.setOpen([{ planoId: "seja-premium", terminaEm: end }]);
  assert.equal((await grantVerifiedPlayPurchase("u1", verified, now, f.deps)).status, "granted");
  assert.equal(f.state().grant?.iniciaEm.toISOString(), end.toISOString());
  assert.equal(f.state().grant?.terminaEm.toISOString(), "2027-01-02T12:00:00.000Z");
});

test("Play orders are never forwarded to Pix providers", () => {
  assert.equal(confirmadorDoPedido("google_play", {}), null);
});
