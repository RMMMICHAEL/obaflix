import { prisma } from "./prisma";
import { migrarContaGmail, type ResultadoMigracaoGoogle } from "./googleLegacyMigration";
import type { PerfilGoogle } from "./googleSignIn";
import type { ObaflixSurface } from "@/config/obaflix-surface";

const selecao = { id: true, email: true, nome: true, avatar: true, role: true, googleSub: true, senhaHash: true, credentialVersion: true } as const;
const conflito = (e: unknown) => typeof e === "object" && e !== null && "code" in e && (e.code === "P2002" || e.code === "P2034");

/** Only for a server-verified Google profile, with the rollout guard checked by the caller.
 * The account, its untrusted legacy credential and its TV refresh tokens change in one transaction. */
export async function migrarContaGmailPrisma(
  perfil: PerfilGoogle, superficie: ObaflixSurface,
  banco: Pick<typeof prisma, "$transaction"> = prisma,
): Promise<ResultadoMigracaoGoogle> {
  try {
    return await banco.$transaction(async tx => {
      const marcador = await tx.$queryRaw<{ ambiente: string }[]>`SELECT "ambiente" FROM "_ObaflixAmbiente"`;
      if (marcador.length !== 1 || marcador[0].ambiente !== "teste") return { ok: false, motivo: "conflito" } as const;
      let hashOriginal: string | null = null;
      return migrarContaGmail(perfil, superficie, {
        porEmail: async email => {
          const u = await tx.user.findUnique({ where: { email }, select: selecao });
          if (!u) return null;
          const { senhaHash, ...conta } = u;
          hashOriginal = senhaHash;
          return { ...conta, temSenha: !!senhaHash };
        },
        migrar: async (conta, sub, proximaVersao) => {
          if (!hashOriginal) return false;
          const r = await tx.user.updateMany({
            where: { id: conta.id, email: conta.email, role: "user", googleSub: null, senhaHash: hashOriginal, credentialVersion: conta.credentialVersion },
            data: { googleSub: sub, senhaHash: null, credentialVersion: proximaVersao },
          });
          if (r.count !== 1) return false;
          await tx.tvRefreshToken.updateMany({
            where: { device: { userId: conta.id }, credentialVersion: { lt: proximaVersao }, revogadoEm: null },
            data: { revogadoEm: new Date() },
          });
          return true;
        },
      });
    }, { isolationLevel: "Serializable" });
  } catch (e) {
    if (conflito(e)) return { ok: false, motivo: "conflito" };
    throw e;
  }
}
