import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { PLANO_SEJA_PREMIUM_ID, PLANOS_FORA_DA_VITRINE, vitrineDoPlano } from "@/lib/billing/vitrine";
import { PRECO_ANUAL, PRECO_MENSAL, PRECO_QUARTER, snapshotNovo, snapshotQuarter } from "@/lib/billing/premiumQuarterCakto";
import { TELAS_ADICIONAIS_MAX } from "@/lib/billing/precificacao";

export const dynamic = "force-dynamic";

/**
 * Catálogo comercial público, deliberadamente sem qualquer dado do gateway.
 *
 * Fonte única da vitrine para TV, `/planos` e checkout: preços das linhas ativas
 * de `PlanoPreco` (dias ou meses de calendário), preço mensal da tela adicional
 * de `PlanoAdicionalPreco`, e benefícios derivados dos direitos de `Plano`.
 *
 * O preço do servidor VIP avulso **não** sai daqui: a oferta segue desligada até
 * ser liberada. Clientes antigos ignoram campos novos.
 */
function createPlansHandler(deps: any = {}) {
  const banco = deps.prisma ?? prisma;
  return async function GET(req?: Request) {
  // `?oferta=<id>` devolve só aquele plano fora da vitrine; qualquer outro valor cai na lista pública de sempre.
  const ofertaPedida = req ? new URL(req.url).searchParams.get("oferta") : null;
  const oferta = ofertaPedida !== null && PLANOS_FORA_DA_VITRINE.has(ofertaPedida) ? ofertaPedida : null;
  const todos = await banco.plano.findMany({
    where: { ativo: true }, orderBy: { ordem: "asc" },
    select: {
      id: true, nome: true, descricao: true, ehPadrao: true,
      filmes: true, series: true, downloads: true, telasMax: true,
      anunciosObrigatorios: true, canaisNivel: true, resolucaoMax: true, cortesNivel: true,
      precos: { where: { ativo: true }, orderBy: { ordem: "asc" }, select: {
        id: true, rotulo: true, duracaoDias: true, duracaoMeses: true, precoCentavos: true, precoOriginalCentavos: true, moeda: true,
      } },
      adicionais: { where: { ativo: true, tipo: "tela", moeda: "BRL" }, select: { precoMensalCentavos: true } },
    },
  });
  let planos = todos.filter((p: any) => (oferta ? p.id === oferta : !PLANOS_FORA_DA_VITRINE.has(p.id)));
  // Com a venda do app ligada, site e TV mostram os mesmos três preços no lugar dos planos antigos.
  const env = deps.env ?? process.env;
  const mensal = snapshotNovo("mensal", env), trimestral = snapshotQuarter(env), anual = snapshotNovo("anual", env);
  const doApp = todos.find((p: any) => p.id === PLANO_SEJA_PREMIUM_ID);
  if (!oferta && doApp && mensal && trimestral && anual) {
    const preco = (id: string, rotulo: string, duracaoDias: number | null, duracaoMeses: number | null, centavos: number) =>
      ({ id, rotulo, duracaoDias, duracaoMeses, precoCentavos: centavos, precoOriginalCentavos: null, moeda: "BRL" });
    planos = [
      ...planos.filter((p: any) => !["basic", "plus", "premium"].includes(p.id)),
      { ...doApp, precos: [
        preco(PRECO_MENSAL, "1 mês", null, 1, mensal.base),
        preco(PRECO_QUARTER, "3 meses", 90, null, trimestral.base),
        preco(PRECO_ANUAL, "1 ano", null, 12, anual.base),
      ] },
    ];
  }
  return NextResponse.json({
    planos: planos.map((linha: any) => {
      const { adicionais, ...plano } = linha;
      const tela = Array.isArray(adicionais) && adicionais.length > 0 ? adicionais[0].precoMensalCentavos : null;
      const vitrine = vitrineDoPlano({ ...plano, telasAdicionaisDisponiveis: tela !== null });
      return {
        ...plano,
        nome: vitrine.nome,
        // Sem tema o cartão não aparece; o plano do app não tem um próprio.
        vitrine: plano.id === PLANO_SEJA_PREMIUM_ID ? { ...vitrine, tema: "ambar" } : vitrine,
        adicionais: { telaMensalCentavos: tela, telasAdicionaisMax: tela !== null ? TELAS_ADICIONAIS_MAX : 0 },
        compravel: plano.precos.length > 0,
      };
    }),
  }, { headers: { "Cache-Control": "no-store" } });
  };
}

// O tipo exportado exige o `Request` que o Next valida; o handler tolera a chamada sem ele (testes).
export const GET = Object.assign(createPlansHandler() as (req: Request) => Promise<Response>, { createForTest: createPlansHandler });
