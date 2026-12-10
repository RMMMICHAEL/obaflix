import type { NextRequest } from "next/server";
import { getUserFromRequest } from "@/lib/authSession";
import { prisma } from "@/lib/prisma";
import { checkRateLimit, clientIp } from "@/lib/requestSecurity";
import { createPlayCheckoutHandler } from "@/lib/billing/googlePlayCheckoutHandler";
import { createPlayAccessTokenProvider, consumePlayPurchase } from "@/lib/billing/googlePlayPublisher";
import { verifyPlayPurchase } from "@/lib/billing/googlePlayVerification";
import { grantVerifiedPlayPurchase } from "@/lib/billing/googlePlayGrant";
import { invalidarEntitlements } from "@/lib/entitlements";
import { playSandbox } from "@/lib/billing/googlePlaySandbox";
import { checkPlayOrder, fulfillPlayPurchase } from "@/lib/billing/googlePlayFulfillment";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

type Credentials = { clientEmail: string; privateKey: string };
let provider: { credentials: Credentials; access: () => Promise<string> } | undefined;
function accessProvider(credentials: Credentials) {
  if (!provider || provider.credentials.clientEmail !== credentials.clientEmail ||
      provider.credentials.privateKey !== credentials.privateKey) {
    provider = { credentials, access: createPlayAccessTokenProvider(credentials) };
  }
  return provider.access;
}

/** Explicit release gate. Never enable until database, recovery, reconciliation and
 * Google Play license-test validation are complete. Production rejects license tests;
 * preview is separately allowlisted and database-marked.
 */
async function handle(req: NextRequest): Promise<Response> {
  const env = process.env;
  const sandbox = playSandbox(env);
  const production = env.OBAFLIX_PLAY_CHECKOUT_ENABLED === "true" &&
    env.OBAFLIX_PLAY_RELEASE_HOMOLOGATED === "true" &&
    env.VERCEL_ENV === "production" && env.OBAFLIX_AMBIENTE !== "teste";
  if (!production && !sandbox) {
    return Response.json({ status: "unavailable" }, { status: 503, headers: { "Cache-Control": "private, no-store" } });
  }
  const accountSecret = env.OBAFLIX_PLAY_ACCOUNT_SECRET ?? "";
  const clientEmail = env.OBAFLIX_PLAY_SERVICE_EMAIL ?? "";
  const privateKey = (env.OBAFLIX_PLAY_SERVICE_PRIVATE_KEY ?? "").replace(/\\n/g, "\n");
  if (Buffer.byteLength(accountSecret) < 32 || !clientEmail || !privateKey.startsWith("-----BEGIN PRIVATE KEY-----")) {
    return Response.json({ status: "unavailable" }, { status: 503, headers: { "Cache-Control": "private, no-store" } });
  }
  const getAccessToken = accessProvider({ clientEmail, privateKey });
  return createPlayCheckoutHandler({
    ready: async () => {
      if (!sandbox) return true;
      const rows = await prisma.$queryRaw<{ id: string }[]> `SELECT "id"::text AS id FROM public."_ObaflixAmbiente" WHERE "id"::text = ${sandbox.databaseId} AND "ambiente" = 'teste'`;
      return rows.length === 1;
    },
    origin: sandbox?.origin ?? "https://obaflix.vercel.app",
    accountSecret,
    user: request => getUserFromRequest(request as NextRequest),
    activeAccount: async userId => (!sandbox || sandbox.allowedAccounts.has(userId)) && !!await prisma.user.findUnique({ where: { id: userId }, select: { id: true } }),
    rate: checkRateLimit,
    ip: request => clientIp(request as NextRequest),
    fulfill: (userId, token) => fulfillPlayPurchase(userId, token, {
      verify: (id, purchaseToken) => verifyPlayPurchase({ userId: id, accountSecret, purchaseToken, allowTestPurchase: !!sandbox, requireTestPurchase: !!sandbox }, getAccessToken),
      checkOrder: (purchase, purchaseToken) => sandbox ? Promise.resolve(purchase.testPurchase === true) : checkPlayOrder(purchase, purchaseToken, getAccessToken),
      grant: (id, purchase) => grantVerifiedPlayPurchase(id, purchase, new Date(), { prisma, invalidar: invalidarEntitlements }, sandbox?.databaseId),
      consume: purchaseToken => consumePlayPurchase(purchaseToken, getAccessToken),
    }),
  })(req);
}

export const GET = handle;
export const POST = handle;
