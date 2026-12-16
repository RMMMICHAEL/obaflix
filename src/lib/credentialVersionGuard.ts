import { credencialDaVersaoAtual, versaoCredencial } from "./credentialVersion";
import { prisma } from "./prisma";

export function versaoCredencialObrigatoria(): boolean {
  return process.env.OBAFLIX_CREDENTIAL_VERSION_ENFORCED === "true";
}

type Reader = (userId: string) => Promise<{ credentialVersion: number } | null>;
const lerVersao: Reader = userId => prisma.user.findUnique({
  where: { id: userId }, select: { credentialVersion: true },
});

/** Rollout switch: only enable after schema and every credential issuer is deployed.
 * Even with the switch off, malformed claims are never accepted. */
export async function credencialAtual(
  userId: string, emitida: unknown,
  deps: { enforced?: boolean; read?: Reader } = {},
): Promise<boolean> {
  if (!userId || versaoCredencial(emitida) === null) return false;
  if (!(deps.enforced ?? versaoCredencialObrigatoria())) return true;
  try {
    const conta = await (deps.read ?? lerVersao)(userId);
    return !!conta && credencialDaVersaoAtual(emitida, conta.credentialVersion);
  } catch {
    return false;
  }
}
