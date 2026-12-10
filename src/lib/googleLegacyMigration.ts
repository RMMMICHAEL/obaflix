import type { ObaflixSurface } from "@/config/obaflix-surface";
import type { PerfilGoogle, UsuarioGoogle } from "./googleSignIn";
import { elegivelMigracaoGmail } from "./googleLegacyMigrationPolicy";
import { proximaVersaoCredencial } from "./credentialVersion";

export type ContaLegadaGoogle = UsuarioGoogle & { credentialVersion: number };
export interface PortasMigracaoGoogle {
  porEmail(email: string): Promise<ContaLegadaGoogle | null>;
  // Implementation must compare-and-set the original identity and credential generation,
  // clear the unverified old password, advance the generation and invalidate durable TV
  // refresh credentials atomically, without changing the user ID or business records.
  migrar(conta: ContaLegadaGoogle, sub: string, proximaVersao: number): Promise<boolean>;
}
export type ResultadoMigracaoGoogle =
  | { ok: true; usuario: ContaLegadaGoogle }
  | { ok: false; motivo: "nao_elegivel" | "conflito" };

/** Transition contract only. Do not call from login until all credential readers
 * and issuers enforce the same durable generation. Receives server-verified identity. */
export async function migrarContaGmail(
  perfil: PerfilGoogle,
  superficie: ObaflixSurface,
  ports: PortasMigracaoGoogle,
): Promise<ResultadoMigracaoGoogle> {
  const conta = await ports.porEmail(perfil.email.trim().toLowerCase());
  if (!conta || !elegivelMigracaoGmail(perfil, conta, superficie)) return { ok: false, motivo: "nao_elegivel" };
  const proxima = proximaVersaoCredencial(conta.credentialVersion);
  if (proxima === null || !await ports.migrar(conta, perfil.sub, proxima)) return { ok: false, motivo: "conflito" };
  return { ok: true, usuario: { ...conta, googleSub: perfil.sub, temSenha: false, credentialVersion: proxima } };
}
