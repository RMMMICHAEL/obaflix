import { test } from "node:test";
import assert from "node:assert/strict";
import { GET } from "../../app/api/billing/plans/route";

const linha = (id: string, cortesNivel = "nenhum") => ({
  id, nome: id, descricao: null, ehPadrao: false, filmes: true, series: true, downloads: false,
  telasMax: 1, anunciosObrigatorios: false, canaisNivel: "nenhum", resolucaoMax: "hd", cortesNivel,
  precos: id === "seja-premium" ? [] : [{ id: `p-${id}`, rotulo: "30 dias", precoCentavos: 1000, moeda: "BRL" }], adicionais: [],
});
const prisma = { plano: { findMany: async () => ["basic", "plus", "premium", "seja-premium", "cortes-pro"].map((id) => linha(id, id === "cortes-pro" ? "pro" : "nenhum")) } };
const env = {
  OBAFLIX_PREMIUM_QUARTER_CAKTO_VENDAS: "true",
  OBAFLIX_PREMIUM_CAKTO_TRIMESTRAL_PRODUCT_ID: "4024b886-55d6-4524-9b44-7e53907eb88f",
  OBAFLIX_PREMIUM_CAKTO_TRIMESTRAL_OFFER_ID: "mfacknk",
};
const planos = async (e: Record<string, string>) =>
  (await (await GET.createForTest({ prisma, env: e })()).json()).planos as { id: string; precos: { precoCentavos: number }[]; vitrine: { tema: string } }[];

test("sem as três ofertas do app a vitrine antiga continua", async () => {
  assert.deepEqual((await planos(env)).map((p) => p.id), ["basic", "plus", "premium", "cortes-pro"]);
});

test("com as ofertas do app: 9,90 / 24,90 / 59,90 no lugar dos planos antigos", async () => {
  const [PRODUTO_ANUAL, OFERTA_ANUAL] = ["2346b88b-18a4-40d1-8723-a838deaf01b4", "468hkd5"];
  const [PRODUTO_MENSAL, OFERTA_MENSAL] = ["9c4982f0-775e-4871-ac57-640bcc0edb41", "zj69c7g"];
  const lista = await planos({
    ...env,
    OBAFLIX_PREMIUM_CAKTO_ANUAL_VENDAS: "true", OBAFLIX_PREMIUM_CAKTO_ANUAL_PRODUCT_ID: PRODUTO_ANUAL,
    OBAFLIX_PREMIUM_CAKTO_ANUAL_OFFER_ID: OFERTA_ANUAL, OBAFLIX_PREMIUM_CAKTO_ANUAL_TAXA_CENTAVOS: "99",
    OBAFLIX_PREMIUM_CAKTO_MENSAL_VENDAS: "true", OBAFLIX_PREMIUM_CAKTO_MENSAL_PRODUCT_ID: PRODUTO_MENSAL,
    OBAFLIX_PREMIUM_CAKTO_MENSAL_OFFER_ID: OFERTA_MENSAL, OBAFLIX_PREMIUM_CAKTO_MENSAL_TAXA_CENTAVOS: "99",
  });
  assert.deepEqual(lista.map((p) => p.id), ["cortes-pro", "seja-premium"]);
  assert.deepEqual(lista[1].precos.map((p) => p.precoCentavos), [990, 2490, 5990]);
  assert.equal(lista[1].vitrine.tema, "ambar");
});
