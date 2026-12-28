import { PLAY_PACKAGE, PLAY_PRODUCT, playTokenFingerprint, type PlayVerification } from "./googlePlayVerification";
import type { GrantResult } from "./googlePlayGrant";

type Purchased = Extract<PlayVerification, { status: "purchased" }>;
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | undefined => v !== null && typeof v === "object" && !Array.isArray(v) ? v as Obj : undefined;

function tenReais(v: unknown): boolean {
  const m = obj(v);
  return m?.currencyCode === "BRL" && (m.units === "10" || m.units === 10) && (m.nanos === 0 || m.nanos === undefined);
}

/** Check actual paid order, not the catalog price or a client-provided value. Only Brazil, no discount offers. */
export function validatePlayOrder(payload: unknown, purchase: Purchased, token: string): boolean {
  const order = obj(payload);
  if (!order || order.orderId !== purchase.orderId || order.purchaseToken !== token || order.state !== "PROCESSED" ||
      !tenReais(order.total) || !Array.isArray(order.lineItems) || order.lineItems.length !== 1) return false;
  const item = obj(order.lineItems[0]);
  const details = obj(item?.oneTimePurchaseDetails);
  return item?.productId === PLAY_PRODUCT && tenReais(item.total) && details?.quantity === 1 &&
    details.offerId == null && details.rentalDetails == null && details.preorderDetails == null &&
    purchase.fingerprint === playTokenFingerprint(token);
}

export async function checkPlayOrder(purchase: Purchased, token: string, getAccessToken: () => Promise<string>, request: typeof fetch = fetch): Promise<boolean> {
  try {
    const access = await getAccessToken();
    if (!access) return false;
    const response = await request("https://androidpublisher.googleapis.com/androidpublisher/v3/applications/" +
      PLAY_PACKAGE + "/orders/" + encodeURIComponent(purchase.orderId), {
      method: "GET", redirect: "error", cache: "no-store", headers: { Authorization: "Bearer " + access },
      signal: AbortSignal.timeout(10000),
    });
    return response.ok && validatePlayOrder(await response.json(), purchase, token);
  } catch { return false; }
}

export type FulfillmentResult = { status: "pending" | "cancelled" | "rejected" | "unavailable" | "conflict" } |
  { status: "fulfilled" | "consume_retry"; terminaEm: Date };

type Ports = {
  verify: (userId: string, token: string) => Promise<PlayVerification>;
  checkOrder: (purchase: Purchased, token: string) => Promise<boolean>;
  grant: (userId: string, purchase: Purchased) => Promise<GrantResult>;
  consume: (token: string) => Promise<"consumed" | "retry">;
};

/** No HTTP exposure yet. A payment is consumed only after the matching durable grant. */
export async function fulfillPlayPurchase(userId: string, token: string, ports: Ports): Promise<FulfillmentResult> {
  try {
    if (!userId) return { status: "rejected" };
    const fingerprint = playTokenFingerprint(token);
    const verified = await ports.verify(userId, token);
    if (verified.status !== "purchased") return { status: verified.status };
    if (verified.fingerprint !== fingerprint) return { status: "rejected" };
    if (!await ports.checkOrder(verified, token)) return { status: "unavailable" };
    const grant = await ports.grant(userId, verified);
    if (grant.status !== "granted" && grant.status !== "already_granted") return { status: grant.status };
    if (!verified.consumed && await ports.consume(token) !== "consumed") {
      return { status: "consume_retry", terminaEm: grant.terminaEm };
    }
    return { status: "fulfilled", terminaEm: grant.terminaEm };
  } catch { return { status: "unavailable" }; }
}
