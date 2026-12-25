import { NextResponse } from "next/server";
import { entitlementsDoUsuario } from "@/lib/entitlements";

type Direitos = { assinatura: { ativa: boolean }; direitos: { filmes: boolean; series: boolean } };

/**
 * "Assistir exige plano". ASSINATURA_OBRIGATORIA=true vale para todas as contas;
 * OBAFLIX_BLOQUEIO_TESTE_CONTAS (ids separados por vírgula) só para as listadas. Sem as duas, nada muda.
 * Não entra no proxy de HLS: sem token/extract liberado não há o que servir, e seria uma consulta por segmento.
 */
export async function negarSemPlano(
  userId: string,
  direitos: (userId: string) => Promise<Direitos> = entitlementsDoUsuario,
  env: Record<string, string | undefined> = process.env,
) {
  const listada = !!userId && (env.OBAFLIX_BLOQUEIO_TESTE_CONTAS ?? "").split(",").some((id) => id.trim() === userId);
  if (env.ASSINATURA_OBRIGATORIA !== "true" && !listada) return null;
  const negar = (status: number, codigo: string, error: string) =>
    NextResponse.json({ codigo, error }, { status, headers: { "Cache-Control": "private, no-store" } });
  try {
    const acesso = await direitos(userId);
    // Plano só de canais/cortes não abre filmes e séries.
    if (acesso.assinatura.ativa && (acesso.direitos.filmes || acesso.direitos.series)) return null;
  } catch {
    return negar(503, "verificacao_indisponivel", "Não foi possível verificar sua assinatura. Tente novamente.");
  }
  return negar(403, "assinatura_necessaria", "É necessária uma assinatura ativa para acessar este conteúdo.");
}
