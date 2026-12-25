import {
  cpfValido, emailDoComprador, nomeCompletoValido,
  soDigitos, telefoneBrasileiroValido,
} from "./pagador";
import type { ContaDoPagador, CorpoDoPagador } from "./pagador";

type Env = Record<string, string | undefined>;
type Duracao = Readonly<{ dias: number } | { meses: number }>;
type Metodo = "pix" | "pix_auto";
type OfertaPremium = Readonly<{
  id: "mensal" | "trimestral" | "anual";
  valorCentavos: number;
  duracao: Duracao;
  metodo: Metodo;
  envOferta: string;
  envProduto: string;
}>;

const OFERTAS = {
  mensal: { id: "mensal", valorCentavos: 990, duracao: { meses: 1 }, metodo: "pix_auto", envOferta: "OBAFLIX_PREMIUM_CAKTO_MENSAL_OFFER_ID", envProduto: "OBAFLIX_PREMIUM_CAKTO_MENSAL_PRODUCT_ID" },
  trimestral: { id: "trimestral", valorCentavos: 2490, duracao: { dias: 90 }, metodo: "pix", envOferta: "OBAFLIX_PREMIUM_CAKTO_TRIMESTRAL_OFFER_ID", envProduto: "OBAFLIX_PREMIUM_CAKTO_TRIMESTRAL_PRODUCT_ID" },
  anual: { id: "anual", valorCentavos: 5990, duracao: { meses: 12 }, metodo: "pix", envOferta: "OBAFLIX_PREMIUM_CAKTO_ANUAL_OFFER_ID", envProduto: "OBAFLIX_PREMIUM_CAKTO_ANUAL_PRODUCT_ID" },
} as const satisfies Record<string, OfertaPremium>;

type Canal = "web" | "apk-direto" | "play-store";

export function ofertaPremiumPix(
  plano: unknown, canal: Canal, env: Env = process.env,
): (OfertaPremium & { ofertaId: string; produtoId: string; moeda: "BRL" }) | null {
  if (env.OBAFLIX_PREMIUM_CAKTO_ATIVO !== "true" || (canal !== "web" && canal !== "apk-direto")) return null;
  if (typeof plano !== "string" || !Object.prototype.hasOwnProperty.call(OFERTAS, plano)) return null;
  const oferta = OFERTAS[plano as keyof typeof OFERTAS];
  const ofertaId = env[oferta.envOferta]?.trim() ?? "";
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(ofertaId)) return null;
  // Não permite reutilizar a mesma oferta para durações ou métodos diferentes.
  if (Object.values(OFERTAS).some(o => o.id !== oferta.id && env[o.envOferta]?.trim() === ofertaId)) return null;
  const produtoId = env[oferta.envProduto]?.trim() ?? "";
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(produtoId)) return null;
  if (Object.values(OFERTAS).some(o => o.id !== oferta.id && env[o.envProduto]?.trim() === produtoId)) return null;
  return { ...oferta, ofertaId, produtoId, moeda: "BRL" };
}

export function pagadorPremiumPix(conta: ContaDoPagador, dados: CorpoDoPagador) {
  const email = emailDoComprador(conta.email);
  const nome = nomeCompletoValido(conta.nome) ? conta.nome : dados.nome;
  const telefone = soDigitos(dados.telefone);
  const cpf = soDigitos(dados.documento);
  if (!email || typeof nome !== "string" || !nomeCompletoValido(nome) ||
      !telefoneBrasileiroValido(telefone) || !cpfValido(cpf)) return null;
  return { name: nome.trim().replace(/\s+/g, " "), email, phone: "55" + telefone, docType: "cpf" as const, docNumber: cpf };
}

type OfertaConfigurada = NonNullable<ReturnType<typeof ofertaPremiumPix>>;
type EvidenciaPaga = {
  id: string;
  referencia: string;
  produtoId: string;
  metodo: Metodo;
  centavos: number;
  moeda: string;
  status: string;
  pagoEm: string | null;
};
type Pendente = Omit<EvidenciaPaga, "status" | "pagoEm"> & { contaId: string; status: "AGUARDANDO"; duracao: Duracao; ofertaId: string };

/** Adaptadores deliberadamente injetados: este módulo não abre rede, não altera
 * produtos e não habilita vendas. A referência deve ser gerada no servidor,
 * e persistida como tentativa em transação antes de contatar o provedor. */
export interface GatewayPremiumPix {
  criar(input: {
    paymentMethod: Metodo;
    customer: NonNullable<ReturnType<typeof pagadorPremiumPix>>;
    items: [{ offerId: string; quantity: 1; offerType: "main" }];
    metadata: { sck: string };
  }, referenciaIdempotente: string, esperado: OfertaConfigurada): Promise<{ id: string; qrCode: string; copiaECola: string } | null>;
}

export async function iniciarPremiumPix(
  entrada: { conta: ContaDoPagador & { id: string }; dados: CorpoDoPagador; plano: unknown; canal: Canal; referencia: string },
  deps: {
    gateway: GatewayPremiumPix;
    reservarTentativa(t: { referencia: string; contaId: string; oferta: OfertaConfigurada }): Promise<boolean>;
    registrarAguardando(p: Pendente): Promise<void>;
    env?: Env;
  },
) {
  const oferta = ofertaPremiumPix(entrada.plano, entrada.canal, deps.env);
  const pagador = pagadorPremiumPix(entrada.conta, entrada.dados);
  const referencia = entrada.referencia;
  if (!oferta || !pagador || !entrada.conta.id || !/^[a-f0-9]{32}$/.test(referencia)) return null;
  if (!await deps.reservarTentativa({ referencia, contaId: entrada.conta.id, oferta })) return null;
  const pix = await deps.gateway.criar({
    paymentMethod: oferta.metodo, customer: pagador,
    items: [{ offerId: oferta.ofertaId, quantity: 1, offerType: "main" }],
    metadata: { sck: referencia },
  }, referencia, oferta);
  if (!pix || !pix.id || !pix.qrCode || !pix.copiaECola) return null;
  await deps.registrarAguardando({
    id: pix.id, referencia, ofertaId: oferta.ofertaId, produtoId: oferta.produtoId, metodo: oferta.metodo,
    centavos: oferta.valorCentavos, moeda: oferta.moeda, duracao: oferta.duracao,
    contaId: entrada.conta.id, status: "AGUARDANDO",
  });
  return { id: pix.id, status: "AGUARDANDO" as const, qrCode: pix.qrCode, copiaECola: pix.copiaECola };
}

/** O webhook pode disparar a consulta, mas não é evidência por si só.
 * ConfirmarEConceder deve ser atômico/idempotente por transação; Pix Automático
 * requer integração separada para associar cada débito futuro à assinatura. */
export async function confirmarPremiumPix(
  pedido: Pendente,
  deps: {
    buscarTransacaoAutenticada(id: string): Promise<EvidenciaPaga | null>;
    confirmarEConcederUmaVez(pedido: Pendente, pagoEm: Date): Promise<boolean>;
  },
): Promise<boolean> {
  // A aprovação do mandato não prova um débito. Sem conciliação de ciclos
  // e de cada cobrança, nenhuma ativação mensal está habilitada neste slice.
  if (pedido.metodo === "pix_auto") return false;
  const revisado = await deps.buscarTransacaoAutenticada(pedido.id);
  if (!revisado || revisado.status !== "paid" || !revisado.pagoEm ||
      revisado.id !== pedido.id || revisado.referencia !== pedido.referencia ||
      revisado.produtoId !== pedido.produtoId || revisado.metodo !== pedido.metodo ||
      revisado.centavos !== pedido.centavos || revisado.moeda !== "BRL" || pedido.moeda !== "BRL") return false;
  const pagoEm = new Date(revisado.pagoEm);
  return Number.isFinite(pagoEm.getTime()) && await deps.confirmarEConcederUmaVez(pedido, pagoEm);
}
