type Env = Record<string, string | undefined>;
export const validSandboxId = (id: string): boolean => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
export type PlaySandbox = { origin: string; databaseId: string; allowedAccounts: Set<string> };

/** Only explicit Preview builds, marked isolated database, and allowlisted Obaflix accounts. */
export function playSandbox(env: Env): PlaySandbox | null {
  if (env.VERCEL_ENV !== "preview" || env.OBAFLIX_AMBIENTE !== "teste" ||
      env.OBAFLIX_PLAY_SANDBOX_ENABLED !== "true") return null;
  const databaseId = env.OBAFLIX_AMBIENTE_ID ?? "";
  if (!validSandboxId(databaseId)) return null;
  const allowedAccounts = new Set((env.OBAFLIX_PLAY_SANDBOX_ACCOUNTS ?? "").split(",").map(v => v.trim()).filter(Boolean));
  if (!allowedAccounts.size || allowedAccounts.size > 20) return null;
  try {
    const url = new URL(env.OBAFLIX_PLAY_SANDBOX_ORIGIN ?? "");
    if (url.protocol !== "https:" || url.hostname === "obaflix.vercel.app" ||
        !url.hostname.endsWith(".vercel.app") || url.origin !== env.OBAFLIX_PLAY_SANDBOX_ORIGIN ||
        new URL(env.NEXTAUTH_URL ?? "").origin !== url.origin) return null;
    return { origin: url.origin, databaseId, allowedAccounts };
  } catch { return null; }
}
