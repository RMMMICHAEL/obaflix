import { playAccountId, PLAY_PRODUCT, playTokenFingerprint } from "./googlePlayVerification";
import type { FulfillmentResult } from "./googlePlayFulfillment";
import { readJsonBody } from "../requestSecurity";

type User = { userId: string; origem: "cookie" | "bearer" };
type CheckoutPorts = {
  /** Backend readiness, not a client flag. Must include rollout and environment checks. */
  ready: () => Promise<boolean>;
  origin: string;
  accountSecret: string;
  user: (req: Request) => Promise<User | null>;
  activeAccount: (userId: string) => Promise<boolean>;
  rate: (key: string, limit: number, seconds: number) => Promise<{ allowed: boolean }>;
  ip: (req: Request) => string;
  fulfill: (userId: string, token: string) => Promise<FulfillmentResult>;
};
const headers = { "Cache-Control": "private, no-store", "Content-Type": "application/json" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers });
const unavailable = () => json({ status: "unavailable" }, 503);

/** HTTP contract for the future native Play checkout. Not yet mounted in production.
 * The authenticated server account is authoritative; the request never chooses an account, product or price.
 */
export function createPlayCheckoutHandler(deps: CheckoutPorts) {
  return async (req: Request): Promise<Response> => {
    try {
      if (!await deps.ready()) return unavailable();
      if (req.method !== "GET" && req.method !== "POST") return json({ status: "method_not_allowed" }, 405);
      const origin = new URL(deps.origin).origin;
      if (!origin.startsWith("https://") || new URL(req.url).origin !== origin ||
          req.headers.get("origin") !== origin) return json({ status: "rejected" }, 403);
      const user = await deps.user(req);
      // Existing native sessions use cookies. TV bearer sessions cannot initiate checkout.
      if (!user || user.origem !== "cookie" || !await deps.activeAccount(user.userId)) return json({ status: "unauthorized" }, 401);
      const [accountLimit, ipLimit] = await Promise.all([
        deps.rate("billing:play:account:" + user.userId, 30, 60),
        deps.rate("billing:play:ip:" + deps.ip(req), 90, 60),
      ]);
      if (!accountLimit.allowed || !ipLimit.allowed) return json({ status: "rate_limited" }, 429);
      if (req.method === "GET") {
        return json({ status: "ready", productId: PLAY_PRODUCT, obfuscatedAccountId: playAccountId(user.userId, deps.accountSecret) });
      }
      if (!req.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return json({ status: "invalid" }, 400);
      let body: unknown;
      try { body = await readJsonBody(req, 8192); } catch { return json({ status: "invalid" }, 400); }
      if (!body || typeof body !== "object" || Array.isArray(body)) return json({ status: "invalid" }, 400);
      const record = body as Record<string, unknown>;
      if (Object.keys(record).length !== 1 || typeof record.purchaseToken !== "string") return json({ status: "invalid" }, 400);
      try { playTokenFingerprint(record.purchaseToken); } catch { return json({ status: "invalid" }, 400); }
      const result = await deps.fulfill(user.userId, record.purchaseToken);
      if (result.status === "fulfilled" || result.status === "consume_retry") {
        return json({ status: result.status, terminaEm: result.terminaEm.toISOString() });
      }
      if (result.status === "pending" || result.status === "cancelled") return json({ status: result.status });
      if (result.status === "conflict") return json({ status: "conflict" }, 409);
      if (result.status === "rejected") return json({ status: "rejected" }, 400);
      return unavailable();
    } catch { return unavailable(); }
  };
}
