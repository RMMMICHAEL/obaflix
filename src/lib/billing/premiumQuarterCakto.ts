import { randomBytes } from "node:crypto";
import QRCode from "qrcode";
import { BASE_CAKTO, TIMEOUT_CAKTO_MS, criarTokenCakto, fingerprintDoPedido, lerConfiguracaoCakto, reaisParaCentavos } from "./cakto";
import type { ConfirmacaoBlackcat, ResultadoConfirmacaoBlackcat, StatusBlackcat } from "./blackcat";
import { pagadorPremiumPix } from "./premiumPix";
import { PLANO_SEJA_PREMIUM_ID } from "./vitrine";

export const PRECO_QUARTER = "preco-seja-premium-90d-cakto-v1";
export const BASE_QUARTER = 2490, TAXA_QUARTER = 99, TOTAL_QUARTER = BASE_QUARTER + TAXA_QUARTER;
export const PLANO_QUARTER = PLANO_SEJA_PREMIUM_ID;
export const PRECO_ANUAL = "preco-seja-premium-12m-cakto-v1";
const PRODUTO_ANUAL = "2346b88b-18a4-40d1-8723-a838deaf01b4";
export const OFERTA_ANUAL = "468hkd5";
export const BASE_ANUAL = 5990;
const TAXA_ANUAL = 99;
export const BASE_MENSAL = 990;
export const PRECO_MENSAL = "preco-seja-premium-30d-cakto-v1";
const PRODUTO_MENSAL = "9c4982f0-775e-4871-ac57-640bcc0edb41";
const OFERTA_MENSAL = "zj69c7g";
export type PlanoAvulso = "trimestral" | "anual" | "mensal";
export const precosAvulsos = new Map<string, { plano: PlanoAvulso; base: number; duracaoDias: number | null; duracaoMeses: number | null }>([
  [PRECO_QUARTER, { plano: "trimestral", base: BASE_QUARTER, duracaoDias: 90, duracaoMeses: null }],
  [PRECO_ANUAL, { plano: "anual", base: BASE_ANUAL, duracaoDias: null, duracaoMeses: 12 }],
  [PRECO_MENSAL, { plano: "mensal", base: BASE_MENSAL, duracaoDias: 30, duracaoMeses: null }],
]);
type Obj = Record<string, unknown>;
type Env = Record<string, string | undefined>;
const obj = (v:unknown): Obj => v && typeof v === "object" && !Array.isArray(v) ? v as Obj : {};
const idOk = (v:unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(v);
const refOk = (v:unknown): v is string => typeof v === "string" && /^[a-f0-9]{32}$/.test(v);
const data = (v:unknown) => typeof v === "string" ? new Date(v.replace(" ", "T")) : new Date(NaN);
export type Snapshot = { produtoId:string; ofertaId:string; base:number; total:number };
export type Vínculo = Snapshot & { referencia:string; transacaoId:string };
type Reserva = { id:string; userId:string; referencia:string; snapshot:Snapshot };
export type RepositorioQuarter = {
  reservar(p: Omit<Reserva, "id">): Promise<{ id:string; criou:boolean } | null>;
  registrar(p: Reserva, transacaoId:string, expiraEm:Date): Promise<boolean>;
  revisar(p: Reserva): Promise<void>;
};
export const snapshotValido = (s:Snapshot) => idOk(s.produtoId) && idOk(s.ofertaId) && s.base === BASE_QUARTER && s.total === TOTAL_QUARTER;

export function taxaConfigurada(valor: string | undefined): number | null {
  if (!valor || !/^(0|[1-9][0-9]{0,9})$/.test(valor)) return null;
  const centavos = Number(valor);
  return centavos <= 2_147_483_647 ? centavos : null;
}

export function snapshotAnualValido(s: Snapshot): boolean {
  return s.produtoId === PRODUTO_ANUAL && s.ofertaId === OFERTA_ANUAL &&
    s.base === BASE_ANUAL && s.total === BASE_ANUAL + TAXA_ANUAL;
}

function snapshotMensalValido(s: Snapshot): boolean {
  return s.produtoId === PRODUTO_MENSAL && s.ofertaId === OFERTA_MENSAL && s.base === BASE_MENSAL &&
    Number.isInteger(s.total) && s.total >= s.base && s.total <= 2_147_483_647;
}

function snapshotDoPlano(plano: PlanoAvulso, s: Snapshot): boolean {
  if (plano === "anual") return snapshotAnualValido(s);
  if (plano === "mensal") return snapshotMensalValido(s);
  return snapshotValido(s);
}

export function snapshotNovo(plano: "anual" | "mensal", env: Env): Snapshot | null {
  const chave = plano === "anual" ? "ANUAL" : "MENSAL";
  const prefixo = `OBAFLIX_PREMIUM_CAKTO_${chave}_`;
  const produtoId = env[prefixo + "PRODUCT_ID"];
  const ofertaId = env[prefixo + "OFFER_ID"];
  const taxa = taxaConfigurada(env[prefixo + "TAXA_CENTAVOS"]);
  if (env[prefixo + "VENDAS"] !== "true" || !idOk(produtoId) || !idOk(ofertaId) || taxa === null) return null;
  if (ofertaId === env.OBAFLIX_PREMIUM_CAKTO_TRIMESTRAL_OFFER_ID ||
      ofertaId === env[`OBAFLIX_PREMIUM_CAKTO_${plano === "anual" ? "MENSAL" : "ANUAL"}_OFFER_ID`]) return null;
  const base = plano === "anual" ? BASE_ANUAL : BASE_MENSAL;
  const snapshot = { produtoId, ofertaId, base, total: base + taxa };
  return snapshotDoPlano(plano, snapshot) ? snapshot : null;
}

export function snapshotQuarter(env:Env):Snapshot|null {
  const ofertaId=env.OBAFLIX_PREMIUM_CAKTO_TRIMESTRAL_OFFER_ID;
  const produtoId=env.OBAFLIX_PREMIUM_CAKTO_TRIMESTRAL_PRODUCT_ID;
  if (env.OBAFLIX_PREMIUM_QUARTER_CAKTO_VENDAS !== "true" || !idOk(produtoId) || !idOk(ofertaId)) return null;
  return { produtoId, ofertaId, base:BASE_QUARTER, total:TOTAL_QUARTER };
}

export async function criarQuarter(
  conta:{ id:string; email:string; nome:string|null }, body:{ nome?:unknown; documento?:unknown; telefone?:unknown },
  snapshot:Snapshot, deps:{
    repositorio:RepositorioQuarter; criarPagamento:(payload:Obj, referencia:string)=>Promise<unknown>;
    agora?:()=>Date; referencia?:()=>string;
  }, plano: PlanoAvulso = "trimestral"
) {
  const pagador = pagadorPremiumPix(conta,body);
  if (!pagador || !conta.id || !snapshotDoPlano(plano, snapshot)) return { erro:"dados_invalidos" as const };
  const referencia = (deps.referencia ?? (()=>randomBytes(16).toString("hex")))();
  if (!refOk(referencia)) throw Error("referencia_invalida");
  const reserva = await deps.repositorio.reservar({userId:conta.id,referencia,snapshot});
  if (!reserva || !reserva.criou) return { erro:"pedido_bloqueado" as const, ...(reserva ? { pedidoId:reserva.id } : {}) };
  const p = { id:reserva.id,userId:conta.id,referencia,snapshot };
  const agora = (deps.agora ?? (()=>new Date()))();
  try {
    const resposta=obj(await deps.criarPagamento({
      paymentMethod:"pix", items:[{offerId:snapshot.ofertaId,quantity:1,offerType:"main"}],
      metadata:{sck:referencia}, customer:{...pagador,fingerprint:fingerprintDoPedido(referencia)}
    },referencia));
    const pix=obj(resposta.pix), expira=data(pix.expirationDate), code=pix.qrCode;
    if (!idOk(resposta.id) || resposta.status !== "waiting_payment" || resposta.paymentMethod !== "pix"
      || (resposta.currency != null && resposta.currency !== "BRL") || obj(resposta.product).id !== snapshot.produtoId
      || obj(resposta.offer).id !== snapshot.ofertaId || reaisParaCentavos(resposta.baseAmount) !== snapshot.base
      || reaisParaCentavos(resposta.amount) !== snapshot.total
      || (plano !== "trimestral" && resposta.discount != null && reaisParaCentavos(resposta.discount) !== 0)
      || typeof code !== "string"
      || !/^000201[ -~]{19,1193}[!-~]$/.test(code) || !(expira.getTime()>agora.getTime())) throw Error("resultado_invalido");
    const png=await QRCode.toBuffer(code,{type:"png",errorCorrectionLevel:"M",width:384,margin:4});
    if (png.byteLength > 48*1024 || !await deps.repositorio.registrar(p,resposta.id,expira)) throw Error("resultado_nao_registrado");
    return { pedidoId:p.id,status:"AGUARDANDO",qrCode:code,copiaECola:code,qrCodePngBase64:png.toString("base64"),
      ...(plano === "trimestral" ? {} : { plano, metodo: "pix" }),
      valorPlanoCentavos:snapshot.base,taxaPagamentoCentavos:snapshot.total-snapshot.base,valorCentavos:snapshot.total,moeda:"BRL",expiraEm:expira.toISOString() };
  } catch (e) {
    // Só o código interno do erro: nunca a resposta, que tem dados do pagador.
    console.warn("premium-pix: criacao sem resultado", e instanceof Error ? e.message.slice(0, 80) : "desconhecido");
    // Cakto may have accepted the POST already. Never send another POST.
    await deps.repositorio.revisar(p);
    return { erro:"resultado_indisponivel_nao_repetir" as const, pedidoId:p.id };
  }
}

const statusDe = (s:unknown):StatusBlackcat|undefined => {
  switch(s) {
    case "waiting_payment": case "pending": case "processing": case "authorized": return "PENDING";
    case "paid": return "PAID";
    case "canceled": case "cancelled": case "expired": case "refused": return "CANCELLED";
    case "refunded": case "chargeback": case "chargedback": return "REFUNDED";
  }
};

/** Offer identity was verified on POST and snapshotted. GET does not always
 * return offer id: when present it MUST match; when absent require every other proof. */
export function evidenciaQuarter(s:Vínculo, payload:unknown, plano: PlanoAvulso = "trimestral"):
  Extract<ResultadoConfirmacaoBlackcat,{ok:false}> | {ok:true;confirmacao:ConfirmacaoBlackcat & {refundedAt?: Date}} {
  const r=obj(payload), status=statusDe(r.status), paid=data(r.paidAt);
  const oferta=obj(r.offer).id ?? r.offerId;
  if (!snapshotDoPlano(plano, s) || !idOk(s.transacaoId) || !refOk(s.referencia)
    || r.id !== s.transacaoId || obj(r.product).id !== s.produtoId
    || (oferta != null && oferta !== s.ofertaId) || r.sck !== s.referencia
    || r.type !== "unique" || r.offer_type !== "main" || r.paymentMethod !== "pix"
    || ((plano !== "trimestral" || r.currency != null) && r.currency !== "BRL")
    || reaisParaCentavos(r.baseAmount) !== s.base || reaisParaCentavos(r.amount) !== s.total
    || (plano !== "trimestral" && r.discount != null && reaisParaCentavos(r.discount) !== 0)
    || !status || (status==="PAID" && !Number.isFinite(paid.getTime()))) return {ok:false,falha:"resposta_invalida"};
  const estorno = data(r.status === "refunded" ? r.refundedAt : r.chargedbackAt);
  return {ok:true,confirmacao:{transactionId:s.transacaoId,status,amount:s.base,paidAt:Number.isFinite(paid.getTime())?paid:null,
    ...(status === "REFUNDED" && Number.isFinite(estorno.getTime()) ? {refundedAt:estorno} : {})}};
}

export function transporteQuarter(env:Env, fetcher:typeof fetch=fetch) {
  const config=lerConfiguracaoCakto(env);
  if (!config) return null;
  const buscar:typeof fetch=(url,op)=>fetcher(url,{...op,redirect:"error"});
  const token=criarTokenCakto(config,buscar);
  async function requisitar(path:string,headers:Record<string,string>,body?:Obj) {
    const t=await token();
    if(!t.ok) return null;
    const r=await buscar(BASE_CAKTO+path,{method:body?"POST":"GET",headers:{...headers,Authorization:"Bearer "+t.token},
      ...(body ? {body:JSON.stringify(body)} : {}),cache:"no-store",signal:AbortSignal.timeout(TIMEOUT_CAKTO_MS)});
    return r.ok ? r.json() : null;
  }
  return {
    criarPagamento:(payload:Obj, ref:string)=>requisitar("/payments/",{"Content-Type":"application/json","X-Idempotency-Key":ref},payload),
    consultarPedido:(id:string)=>idOk(id)?requisitar("/orders/"+encodeURIComponent(id)+"/",{}):Promise.resolve(null)
  };
}
