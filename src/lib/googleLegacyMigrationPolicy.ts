import type { PerfilGoogle, UsuarioGoogle } from "./googleSignIn";
import type { ObaflixSurface } from "@/config/obaflix-surface";

/** Eligibility only; never grants access or changes credentials. The caller must
 * have validated the Google identity on the server. No Gmail aliases are merged. */
export function elegivelMigracaoGmail(
  perfil: PerfilGoogle,
  conta: UsuarioGoogle,
  superficie: ObaflixSurface,
): boolean {
  if (superficie !== "public" || conta.role !== "user" || !conta.temSenha || conta.googleSub !== null) return false;
  if (perfil.emailVerificado !== true || perfil.dominioGerenciado !== false) return false;
  if (!/^[0-9]{8,64}$/.test(perfil.sub)) return false;
  const email = perfil.email.trim().toLowerCase();
  if (!/^[a-z0-9.]+@gmail\.com$/.test(email)) return false;
  return conta.email === email;
}
