import { PLAY_PACKAGE } from "./googlePlayVerification";

const BASE = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications/" + PLAY_PACKAGE + "/externalTransactions";
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | undefined => v !== null && typeof v === "object" && !Array.isArray(v) ? v as Obj : undefined;
export type ExternalSale = {
  /** Server-generated opaque ID persisted before reporting; not a client identifier. */
  id: string;
  externalTransactionToken: string;
  paidAt: Date;
  preTaxCents: number;
  taxCents: number;
  region: "BR";
};
type ReportResult = "reported" | "refunded" | "retry" | "conflict" | "invalid";
const money = (cents: number) => ({ currency: "BRL", priceMicros: String(cents * 10000) });
const goodTime = (d: Date) => d instanceof Date && Number.isFinite(d.getTime());
function valid(s: ExternalSale, now: Date): boolean {
  return /^[a-zA-Z0-9_-]{1,63}$/.test(s.id) && typeof s.externalTransactionToken === "string" &&
    s.externalTransactionToken.length > 0 && s.externalTransactionToken.length <= 8192 &&
    !/\s/.test(s.externalTransactionToken) && s.region === "BR" &&
    Number.isSafeInteger(s.preTaxCents) && s.preTaxCents > 0 &&
    Number.isSafeInteger(s.taxCents) && s.taxCents >= 0 &&
    s.preTaxCents + s.taxCents === 1000 &&
    goodTime(s.paidAt) && goodTime(now) && s.paidAt.getTime() <= now.getTime() + 60000;
}
function amountMatches(v: unknown, cents: number): boolean {
  const m = obj(v);
  return m?.currency === "BRL" && m.priceMicros === money(cents).priceMicros;
}
function matchSale(value: unknown, sale: ExternalSale): boolean {
  const r = obj(value);
  const one = obj(r?.oneTimeTransaction);
  return r?.packageName === PLAY_PACKAGE && r.externalTransactionId === sale.id &&
    !!one && (one.externalTransactionToken === undefined || one.externalTransactionToken === sale.externalTransactionToken) &&
    !r.recurringTransaction && !r.testPurchase &&
    amountMatches(r.originalPreTaxAmount, sale.preTaxCents) &&
    amountMatches(r.originalTaxAmount, sale.taxCents) &&
    typeof r.transactionTime === "string" && Date.parse(r.transactionTime) === sale.paidAt.getTime() &&
    obj(r.userTaxAddress)?.regionCode === sale.region;
}
function state(value: unknown, sale: ExternalSale): ReportResult {
  if (!matchSale(value, sale)) return "conflict";
  const r = obj(value)!;
  if (r.transactionState === "TRANSACTION_CANCELED" &&
      amountMatches(r.currentPreTaxAmount, 0) && amountMatches(r.currentTaxAmount, 0)) return "refunded";
  if (r.transactionState === "TRANSACTION_REPORTED" &&
      amountMatches(r.currentPreTaxAmount, sale.preTaxCents) && amountMatches(r.currentTaxAmount, sale.taxCents)) return "reported";
  return "conflict";
}
type Ports = { access: () => Promise<string>; request?: typeof fetch; now?: Date };
async function call(ports: Ports, url: string, method: "GET" | "POST", body?: unknown) {
  const access = await ports.access();
  if (!access || /\s/.test(access)) throw new Error("external_reporting_unavailable");
  return (ports.request ?? fetch)(url, {
    method, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10000),
    headers: { Authorization: "Bearer " + access, "Content-Type": "application/json", Accept: "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
async function existing(s: ExternalSale, ports: Ports): Promise<ReportResult> {
  const response = await call(ports, BASE + "/" + encodeURIComponent(s.id), "GET");
  if (!response.ok) return "retry";
  return state(await response.json(), s);
}
/** Transport only: call from a durable outbox after the Blackcat server confirms payment.
 * Do not expose to clients. Taxes must come from verified accounting data.
 */
export async function reportExternalSale(sale: ExternalSale, ports: Ports): Promise<ReportResult> {
  if (!valid(sale, ports.now ?? new Date())) return "invalid";
  try {
    const response = await call(ports, BASE + "?" + new URLSearchParams({ externalTransactionId: sale.id }), "POST", {
      originalPreTaxAmount: money(sale.preTaxCents),
      originalTaxAmount: money(sale.taxCents),
      transactionTime: sale.paidAt.toISOString(),
      oneTimeTransaction: { externalTransactionToken: sale.externalTransactionToken },
      userTaxAddress: { regionCode: sale.region },
    });
    if (response.ok) return state(await response.json(), sale);
    // A retry with the same id must verify the existing transaction, never create a new id.
    if (response.status === 409) return existing(sale, ports);
    return "retry";
  } catch {
    try { return await existing(sale, ports); } catch { return "retry"; }
  }
}
/** Only report a full refund after provider-side confirmation. Never issues a Blackcat refund. */
export async function reportExternalRefund(sale: ExternalSale, refundedAt: Date, ports: Ports): Promise<ReportResult> {
  const now = ports.now ?? new Date();
  if (!valid(sale, now) || !goodTime(refundedAt) || refundedAt < sale.paidAt || refundedAt.getTime() > now.getTime() + 60000) return "invalid";
  try {
    const current = await existing(sale, ports);
    if (current !== "reported") return current;
    const response = await call(ports, BASE + "/" + encodeURIComponent(sale.id) + ":refund", "POST", {
      refundTime: refundedAt.toISOString(), fullRefund: {},
    });
    if (response.ok) {
      const result = state(await response.json(), sale);
      return result === "refunded" ? result : "retry";
    }
    const result = await existing(sale, ports);
    return result === "reported" ? "retry" : result;
  } catch { return "retry"; }
}
