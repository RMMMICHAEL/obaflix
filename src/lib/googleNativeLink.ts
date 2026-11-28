import { canRoleSignInToSurface, type ObaflixSurface } from "@/config/obaflix-surface";
import { normalizarEmail, type PerfilGoogle, type UsuarioGoogle, type ResultadoGoogle } from "./googleSignIn";

type Conta = UsuarioGoogle & { senhaHash: string | null };
type Ports = {
  porEmail(email: string): Promise<Conta | null>;
  limitar(userId: string): Promise<boolean>;
  conferir(senha: string, hash: string): Promise<boolean>;
  vincular(conta: Conta, sub: string): Promise<boolean>;
};
export type NativeLinkResult = ResultadoGoogle | { ok: false; motivo: "senha_incorreta" | "muitas_tentativas" };

/** Only receives a Google profile whose signature, audience and nonce have been verified. */
export async function vincularGoogleNativo(perfil: PerfilGoogle, senha: string, superficie: ObaflixSurface, ports: Ports): Promise<NativeLinkResult> {
  const email = normalizarEmail(perfil.email);
  if (!email || !perfil.emailVerificado || typeof perfil.sub !== "string" || perfil.sub.length < 8 || perfil.sub.length > 64)
    return { ok: false, motivo: "email_nao_verificado" };
  if (!senha || senha.length > 128) return { ok: false, motivo: "senha_incorreta" };
  const conta = await ports.porEmail(email);
  if (!conta || !conta.senhaHash || !conta.temSenha || (conta.googleSub && conta.googleSub !== perfil.sub))
    return { ok: false, motivo: "conflito_de_conta" };
  if (!canRoleSignInToSurface(conta.role, superficie)) return { ok: false, motivo: "papel_nao_autorizado" };
  if (!await ports.limitar(conta.id)) return { ok: false, motivo: "muitas_tentativas" };
  if (!await ports.conferir(senha, conta.senhaHash)) return { ok: false, motivo: "senha_incorreta" };
  // Compare-and-set also checks the original email, role, hash and sub at write time.
  if (!await ports.vincular(conta, perfil.sub)) return { ok: false, motivo: "conflito_de_conta" };
  const { senhaHash: _hash, ...usuario } = conta;
  void _hash;
  return { ok: true, usuario: { ...usuario, googleSub: perfil.sub }, acao: conta.googleSub ? "entrou" : "vinculada" };
}
