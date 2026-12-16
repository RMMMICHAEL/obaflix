import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { invalidarEntitlements } from "@/lib/entitlements";
import { PRECO_SEJA_PREMIUM } from "./sejaPremium";
import { PLANO_SEJA_PREMIUM_ID } from "./vitrine";
import type { PlayVerification } from "./googlePlayVerification";
import { validSandboxId } from "./googlePlaySandbox";

type Verified = Extract<PlayVerification, { status: "purchased" }>;
export type GrantResult = { status: "granted" | "already_granted"; pedidoId: string; terminaEm: Date } |
  { status: "rejected" | "conflict" | "unavailable" };

/** Only use a purchase verified by our server, never a request body. */
export async function grantVerifiedPlayPurchase(userId: string, purchase: Verified, now = new Date(), deps = {
  prisma, invalidar: invalidarEntitlements,
}, sandboxId?: string): Promise<GrantResult> {
  if (Boolean(purchase.testPurchase) !== Boolean(sandboxId) || (sandboxId && !validSandboxId(sandboxId))) return { status: "rejected" };
  if (!userId || purchase.status !== "purchased" || !/^[a-f0-9]{64}$/.test(purchase.fingerprint) ||
      !purchase.orderId || !Number.isFinite(now.getTime()) || !Number.isFinite(purchase.completedAt.getTime()) ||
      purchase.completedAt > new Date(now.getTime() + 60_000)) return { status: "rejected" };
  const transacaoId = "play:" + purchase.fingerprint;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const result: GrantResult = await deps.prisma.$transaction(async tx => {
        // In the same DB transaction as the grant: test purchases cannot reach an unmarked DB.
        if (sandboxId) {
          const rows = await tx.$queryRaw<{ id: string }[]> `SELECT "id"::text AS id FROM public."_ObaflixAmbiente" WHERE "id"::text = ${sandboxId} AND "ambiente" = 'teste'`;
          if (rows.length !== 1) return { status: "rejected" };
        }
        const existing = await tx.pedidoPagamento.findUnique({ where: { transacaoId }, include: { assinatura: true } });
        if (existing) {
          const a = existing.assinatura;
          if (existing.provedor !== "google_play" || existing.userId !== userId ||
              existing.planoId !== PLANO_SEJA_PREMIUM_ID || existing.status !== "PAGO" ||
              !a || a.userId !== userId || a.planoId !== PLANO_SEJA_PREMIUM_ID || a.status === "CANCELADA" || a.status === "SUSPENSA") {
            return { status: "conflict" };
          }
          return { status: "already_granted", pedidoId: existing.id, terminaEm: a.terminaEm };
        }
        if (purchase.consumed) return { status: "rejected" };
        const price = await tx.planoPreco.findUnique({
          where: { id: PRECO_SEJA_PREMIUM.id }, include: { plano: true },
        });
        if (!price || !price.ativo || price.planoId !== PLANO_SEJA_PREMIUM_ID || !price.plano.ativo ||
            price.plano.anunciosObrigatorios !== false || price.plano.cortesNivel !== "nenhum" ||
            price.duracaoDias !== 30 || price.duracaoMeses !== null ||
            price.precoCentavos !== 1000 || price.moeda !== "BRL") return { status: "unavailable" };
        const open = await tx.assinatura.findMany({
          where: { userId, status: "ATIVA", terminaEm: { gt: now }, plano: { cortesNivel: "nenhum" } },
          select: { planoId: true, terminaEm: true },
        });
        if (open.some(a => a.planoId !== PLANO_SEJA_PREMIUM_ID)) return { status: "conflict" };
        const iniciaEm = new Date(Math.max(now.getTime(), ...open.map(a => a.terminaEm.getTime())));
        const terminaEm = new Date(iniciaEm.getTime() + 30 * 86400000);
        const pedido = await tx.pedidoPagamento.create({ data: {
          userId, planoId: price.planoId, planoPrecoId: price.id, provedor: "google_play",
          status: "PAGO", valorCentavos: price.precoCentavos, moeda: price.moeda,
          duracaoDias: 30, valorPlanoCentavos: price.precoCentavos, refExterna: randomUUID(),
          transacaoId, operacao: open.length ? "renovacao" : "nova",
        } });
        await tx.assinatura.create({ data: {
          userId, planoId: price.planoId, planoPrecoId: price.id, pedidoId: pedido.id,
          status: "ATIVA", origem: "pagamento", iniciaEm, terminaEm,
        } });
        return { status: "granted", pedidoId: pedido.id, terminaEm };
      }, { isolationLevel: "Serializable" });
      if (result.status === "granted" || result.status === "already_granted") await deps.invalidar(userId);
      return result;
    } catch (error) {
      const code = (error as { code?: string } | null)?.code;
      if ((code === "P2034" || code === "P2002") && attempt < 2) continue;
      return { status: "unavailable" };
    }
  }
  return { status: "unavailable" };
}
