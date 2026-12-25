import { NextResponse } from "next/server";
import { entitlementsDoUsuario } from "@/lib/entitlements";

/**
 * Ensaio do "somente assinantes": só as contas listadas em OBAFLIX_BLOQUEIO_TESTE_CONTAS
 * (ids separados por vírgula) precisam de plano. Sem a variável, nada muda.
 * shortcut: cobre authorize, fontes e fonte-nativa (filmes/séries no app); o bloqueio geral cobre o resto.
 */
export async function negarContaEmTeste(
  userId: string,
  direitos: (userId: string) => Promise<{ assinatura: { ativa: boolean } }> = entitlementsDoUsuario,
  env: Record<string, string | undefined> = process.env,
) {
  if (!(env.OBAFLIX_BLOQUEIO_TESTE_CONTAS ?? "").split(",").some((id) => id.trim() === userId && userId)) return null;
  const negar = (status: number, codigo: string, error: string) =>
    NextResponse.json({ codigo, error }, { status, headers: { "Cache-Control": "private, no-store" } });
  try {
    if ((await direitos(userId)).assinatura.ativa) return null;
  } catch {
    return negar(503, "verificacao_indisponivel", "Não foi possível verificar sua assinatura. Tente novamente.");
  }
  return negar(403, "assinatura_necessaria", "É necessária uma assinatura ativa para acessar este conteúdo.");
}
