import { prisma } from "@/lib/prisma";
import { invalidarEntitlements } from "@/lib/entitlements";
import { PLAY_PACKAGE, playTokenFingerprint } from "./googlePlayVerification";
import { PLANO_SEJA_PREMIUM_ID } from "./vitrine";

type VoidResult = "revoked" | "already_revoked" | "not_found" | "conflict" | "retry";

/** Only call with a token read directly from the authenticated Google Voided Purchases API. */
export async function revokeVoidedPlayPurchase(token: string, deps = { prisma, invalidar: invalidarEntitlements }): Promise<VoidResult> {
  try {
    const transacaoId = "play:" + playTokenFingerprint(token);
    const result = await deps.prisma.$transaction(async tx => {
      const order = await tx.pedidoPagamento.findUnique({ where: { transacaoId }, include: { assinatura: true } });
      if (!order) return { status: "not_found" as const };
      const grant = order.assinatura;
      if (order.provedor !== "google_play" || order.planoId !== PLANO_SEJA_PREMIUM_ID ||
          !order.userId || !grant || grant.userId !== order.userId || grant.planoId !== PLANO_SEJA_PREMIUM_ID) {
        return { status: "conflict" as const };
      }
      if (order.status === "ESTORNADO" && grant.status === "CANCELADA") return { status: "already_revoked" as const, userId: order.userId };
      if (order.status !== "PAGO" && order.status !== "ESTORNADO") return { status: "conflict" as const };
      await tx.pedidoPagamento.update({ where: { id: order.id }, data: { status: "ESTORNADO" } });
      await tx.assinatura.update({ where: { id: grant.id }, data: { status: "CANCELADA" } });
      return { status: "revoked" as const, userId: order.userId };
    }, { isolationLevel: "Serializable" });
    if ("userId" in result && result.userId) await deps.invalidar(result.userId);
    return result.status;
  } catch { return "retry"; }
}

type ScanResult = { status: "complete" | "retry"; checked: number; revoked: number; pages: number };

/** Bounded pagination. Repeat overlapping scans; never report completion for a partial scan. */
export async function reconcileVoidedPlayPurchases(
  getAccessToken: () => Promise<string>,
  revoke: (token: string) => Promise<VoidResult>,
  request: typeof fetch = fetch,
  maxPages = 20,
): Promise<ScanResult> {
  let checked = 0, revoked = 0, pages = 0;
  const retry = (): ScanResult => ({ status: "retry", checked, revoked, pages });
  const seen = new Set<string>();
  let next: string | undefined;
  try {
    const access = await getAccessToken();
    if (!access || !Number.isSafeInteger(maxPages) || maxPages < 1) return retry();
    do {
      if (pages >= maxPages) return retry();
      const query = new URLSearchParams({ type: "0", maxResults: "100" });
      if (next) query.set("token", next);
      const response = await request("https://androidpublisher.googleapis.com/androidpublisher/v3/applications/" +
        PLAY_PACKAGE + "/purchases/voidedpurchases?" + query.toString(), {
        method: "GET", redirect: "error", cache: "no-store", headers: { Authorization: "Bearer " + access },
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) return retry();
      const body = await response.json();
      if (!body || typeof body !== "object" || Array.isArray(body)) return retry();
      const rows = body.voidedPurchases ?? [];
      if (!Array.isArray(rows)) return retry();
      pages++;
      for (const row of rows) {
        if (typeof row?.purchaseToken !== "string" || !row.purchaseToken) return retry();
        playTokenFingerprint(row.purchaseToken);
        const result = await revoke(row.purchaseToken);
        checked++;
        if (result === "revoked") revoked++;
        else if (result === "retry" || result === "conflict") return retry();
      }
      next = body.tokenPagination?.nextPageToken;
      if (next !== undefined && (typeof next !== "string" || !next || seen.has(next))) return retry();
      if (next) seen.add(next);
    } while (next);
    return { status: "complete", checked, revoked, pages };
  } catch { return retry(); }
}
