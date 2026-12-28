import { createHash, createHmac, timingSafeEqual } from "node:crypto";

// Backend only. The Play Console product must be configured before enabling checkout.
export const PLAY_PACKAGE = "com.obaflix";
export const PLAY_PRODUCT = "obaflix_premium_30d";

type Obj = Record<string, unknown>;
function object(value: unknown): Obj | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Obj : undefined;
}

/** Stable, opaque account identifier; never send the user's email or raw id to Google. */
export function playAccountId(userId: string, secret: string): string {
  if (!userId || Buffer.byteLength(secret) < 32) throw new Error("play_account_configuration");
  return createHmac("sha256", secret).update("obaflix-play-account:v1:").update(userId).digest("hex");
}

function unsafeChars(value: string): boolean {
  return [...value].some(c => !c.trim() || c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);
}

function validToken(token: string): boolean {
  return typeof token === "string" && token.length > 0 && token.length <= 4096 && !unsafeChars(token);
}

export function playTokenFingerprint(token: string): string {
  if (!validToken(token)) throw new Error("play_invalid_token");
  return createHash("sha256").update(token).digest("hex");
}

export type PlayVerification =
  | { status: "purchased"; orderId: string; completedAt: Date; consumed: boolean; fingerprint: string; testPurchase?: true }
  | { status: "pending" | "cancelled" | "rejected" | "unavailable" };

export type PlayVerificationOptions = {
  userId: string;
  accountSecret: string;
  purchaseToken: string;
  allowTestPurchase?: boolean;
  requireTestPurchase?: boolean;
  /** Test purchases must never grant production entitlements. */
  now?: Date;
};

const rejected: PlayVerification = { status: "rejected" };

/**
 * Validate only a trusted Android Publisher API response (never client JSON).
 * Consumed purchases still require a matching persisted grant for idempotency;
 * this function intentionally does not grant rights or consume anything.
 */
export function validatePlayPurchase(payload: unknown, options: PlayVerificationOptions): PlayVerification {
  const body = object(payload);
  if (!body || !validToken(options.purchaseToken)) return rejected;
  const expectedAccount = playAccountId(options.userId, options.accountSecret);
  const received = body.obfuscatedExternalAccountId;
  if (typeof received !== "string" || !/^[a-f0-9]{64}$/.test(received) ||
      !timingSafeEqual(Buffer.from(received), Buffer.from(expectedAccount))) return rejected;
  const isTest = object(body.testPurchaseContext)?.fopType === "TEST";
  if (body.testPurchaseContext != null && (!options.allowTestPurchase || !isTest)) return rejected;
  if (options.requireTestPurchase && !isTest) return rejected;
  const lines = body.productLineItem;
  if (!Array.isArray(lines) || lines.length !== 1) return rejected;
  const item = object(lines[0]);
  const offer = object(item?.productOfferDetails);
  if (item?.productId !== PLAY_PRODUCT || !offer || offer.quantity !== 1 ||
      offer.rentOfferDetails != null || offer.preorderOfferDetails != null) return rejected;
  const state = object(body.purchaseStateContext)?.purchaseState;
  if (state === "PENDING") return { status: "pending" };
  if (state === "CANCELLED") return { status: "cancelled" };
  if (state !== "PURCHASED" || offer.refundableQuantity !== 1) return rejected;
  const consumption = offer.consumptionState;
  if (consumption !== "CONSUMPTION_STATE_CONSUMED" &&
      consumption !== "CONSUMPTION_STATE_YET_TO_BE_CONSUMED") return rejected;
  const fingerprint = playTokenFingerprint(options.purchaseToken);
  const orderId = typeof body.orderId === "string" && body.orderId.trim() && body.orderId.length <= 256
    ? body.orderId : isTest ? "license:" + fingerprint : null;
  if (!orderId || typeof body.purchaseCompletionTime !== "string") return rejected;
  const completedAt = new Date(body.purchaseCompletionTime);
  const now = options.now ?? new Date();
  if (!Number.isFinite(completedAt.getTime()) || !Number.isFinite(now.getTime()) ||
      completedAt.getTime() > now.getTime() + 60_000) return rejected;
  return { status: "purchased", orderId, completedAt,
    consumed: consumption === "CONSUMPTION_STATE_CONSUMED",
    fingerprint, ...(isTest ? { testPurchase: true as const } : {}) };
}

/** OAuth credentials are supplied exclusively by the future backend credential provider. */
export async function verifyPlayPurchase(
  options: PlayVerificationOptions,
  getAccessToken: () => Promise<string>,
  request: typeof fetch = fetch,
): Promise<PlayVerification> {
  if (!validToken(options.purchaseToken)) return rejected;
  try {
    const access = await getAccessToken();
    if (!access || unsafeChars(access)) return { status: "unavailable" };
    const url = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications/" +
      PLAY_PACKAGE + "/purchases/productsv2/tokens/" + encodeURIComponent(options.purchaseToken);
    const response = await request(url, {
      method: "GET", redirect: "error", cache: "no-store",
      headers: { Authorization: "Bearer " + access, Accept: "application/json" },
      signal: AbortSignal.timeout(10000),
    });
    if (response.status === 404 || response.status === 400) return rejected;
    if (!response.ok) return { status: "unavailable" };
    return validatePlayPurchase(await response.json(), options);
  } catch {
    // Never log credentials, purchase tokens, response bodies or exception messages.
    return { status: "unavailable" };
  }
}
