import { repoQuarter } from "../billing/premiumQuarterRepo";
import { readFileSync } from "node:fs";
import { MOTIVOS_DE_REVISAO } from "../billing/revisao";
import { test } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { GET, POST } from "../../app/api/billing/premium-pix/route";
import { confirmarPedidoPorId } from "../billing/confirmacao";
import { criarQuarter, evidenciaQuarter, PLANO_QUARTER, PRECO_QUARTER, snapshotQuarter, transporteQuarter } from "../billing/premiumQuarterCakto";
import { criarFake, pedido, AGORA } from "./helpers/billingConfirmacaoFake";
import { resolverEntitlements } from "../entitlements";
import { decidirAnuncio } from "../ads/politica";
import { PLANO_GRATUITO } from "../planos";

const envio={nome:"Pessoa Ficticia",documento:"52998224725",telefone:"11999999999"};
const conta={id:"owner-fixture",email:"owner@example.invalid",nome:null};
const ref="a".repeat(32);
const env={OBAFLIX_PREMIUM_QUARTER_CAKTO_VENDAS:"true",OBAFLIX_PREMIUM_CAKTO_TRIMESTRAL_PRODUCT_ID:"qproduto",
  OBAFLIX_PREMIUM_CAKTO_TRIMESTRAL_OFFER_ID:"qoferta"};
const snap=snapshotQuarter(env)!;
// Com espaço, como o nome do recebedor vem no BR Code real.
const qr="000201FIXTURE NAO PAGAVEL APENAS TESTE";
const create={id:"tx",status:"waiting_payment",paymentMethod:"pix",product:{id:"qproduto"},offer:{id:"qoferta"},
  baseAmount:"24.90",amount:"25.89",pix:{qrCode:qr,expirationDate:"2099-09-10T12:15:00Z"}};
const paid={id:"tx",status:"paid",type:"unique",offer_type:"main",paymentMethod:"pix",product:{id:"qproduto"},currency:"BRL",
  sck:ref,baseAmount:"24.90",amount:"25.89",paidAt:AGORA.toISOString()};

test("quote authenticates owner, refuses Play and off flag with no provider I/O", async()=>{
  let payments=0;
  const deps:any={env,banco:{},usuario:async()=>({userId:conta.id,origem:"cookie"}),
    transporte:()=>({criarPagamento:async()=>{payments++;},consultarPedido:async()=>assert.fail()}),preco:async()=>true,elegivel:async(id:string)=>id===conta.id};
  const req=(ua="Obaflix Android")=>new NextRequest("https://fixture.example/api/billing/premium-pix",{headers:{"user-agent":ua}});
  const h=GET.createForTest(deps);
  const r=await h.GET(req());
  assert.equal(r.status,200);
  assert.deepEqual(await r.json(),{disponivel:true,plano:"trimestral",valorPlanoCentavos:2490,taxaPagamentoCentavos:99,valorCentavos:2589,moeda:"BRL"});
  assert.equal((await h.GET(req("ObaflixPlay/1"))).status,404);
  assert.equal((await GET.createForTest({...deps,env:{}}).GET(req())).status,404);
  assert.equal((await GET.createForTest({...deps,usuario:async()=>null}).GET(req())).status,401);
  assert.equal(payments,0);
});

test("creation derives the buyer from session, reserves first and does not duplicate on retry", async()=>{
  const calls:string[]=[];
  let created=false;
  let aberto:any=null; const guardado=new Map<string,string>(); const confirmados:string[]=[];
  const repo={
    reservar:async(p:any)=>{assert.equal(p.userId,conta.id);assert.deepEqual(p.snapshot,snap);calls.push("reserve");
      const novo=!created;created=true;return {id:"p",criou:novo};},
    registrar:async()=>{calls.push("registrar");aberto={id:"p",planoPrecoId:PRECO_QUARTER,expiraEm:new Date("2099-09-10T12:15:00Z")};return true;},revisar:async()=>{calls.push("revisar");}
  };
  const deps:any={env,banco:{user:{findUnique:async({where}:any)=>{assert.equal(where.id,conta.id);return conta;}},
      pedidoPagamento:{findFirst:async({where}:any)=>{assert.equal(where.userId,conta.id);assert.equal(where.planoPrecoId,PRECO_QUARTER);return aberto;}}},
    guardado:{get:async(k:string)=>guardado.get(k)??null,set:async(k:string,v:string)=>{guardado.set(k,v);}},
    confirmar:async(id:string)=>{confirmados.push(id);aberto=null;},
    usuario:async()=>({origem:"cookie",userId:conta.id}), limitar:async()=>({allowed:true}),preco:async()=>true,repo:()=>repo,
    transporte:()=>({criarPagamento:async(payload:any,key:string)=>{
      calls.push("post");assert.equal(payload.customer.email,conta.email);assert.equal(payload.metadata.sck,key);
      assert.deepEqual(payload.items,[{offerId:"qoferta",quantity:1,offerType:"main"}]);return create;
    }})};
  const req=(b:unknown,origin="https://fixture.example")=>new NextRequest("https://fixture.example/api/billing/premium-pix",
    {method:"POST",headers:{"host":"fixture.example","origin":origin,"content-type":"application/json"},body:JSON.stringify(b)});
  const h=POST.createForTest(deps);
  assert.equal((await h.POST(req({...envio,email:"forjado@example.invalid"}))).status,400);
  assert.equal((await h.POST(req(envio,"https://other.example"))).status,403);
  assert.deepEqual(calls,[]);
  assert.equal((await h.POST(req({}))).status,404);
  assert.deepEqual(calls,[]);
  const r=await h.POST(req(envio));assert.equal(r.status,201);
  const body=await r.json();
  assert.equal(body.status,"AGUARDANDO");assert.equal(body.valorCentavos,2589);assert.equal(body.copiaECola,qr);
  assert.ok(body.qrCodePngBase64.startsWith("iVBORw0KGgo"));
  assert.equal(Object.hasOwn(body,"email"),false);
  const reaberto=await h.POST(req(envio));assert.equal(reaberto.status,201);assert.deepEqual(await reaberto.json(),body);
  assert.deepEqual(calls,["reserve","post","registrar"]);
  aberto={...aberto,expiraEm:new Date(0)};
  assert.equal((await h.POST(req(envio))).status,409);
  assert.deepEqual(confirmados,["p"]);
});

test("amount changed at provider: no QR, hold reservation for review, no duplicate", async()=>{
  let tried=false;
  const calls:string[]=[];
  const dep={referencia:()=>ref,agora:()=>AGORA, repositorio:{
    async reservar(){const criou=!tried;tried=true;return {id:"p",criou};},
    async registrar(){assert.fail("must not provide invalid QR");return false;},
    async revisar(){calls.push("review");}
  }, async criarPagamento(){calls.push("post");return {...create,amount:"25.90"};}};
  assert.equal((await criarQuarter(conta,envio,snap,dep)).erro,"resultado_indisponivel_nao_repetir");
  assert.equal((await criarQuarter(conta,envio,snap,dep)).erro,"pedido_bloqueado");
  assert.deepEqual(calls,["post","review"]);
});

test("provider authentication with fixture only; checked payment unlocks the actual ads rule exactly once",async()=>{
  const p={...pedido(),userId:conta.id,provedor:"cakto",planoId:PLANO_QUARTER,planoPrecoId:PRECO_QUARTER,
    valorCentavos:2490,duracaoDias:90,refExterna:ref,operacao:"nova"};
  const f=criarFake({pedido:p});
  let resposta:any={...paid,status:"waiting_payment",paidAt:null};
  const testFetch:typeof fetch=async(url,op)=>{
    assert.equal(op?.redirect,"error");
    if(String(url).endsWith("/token/")) return Response.json({access_token:"local-test",expires_in:3600});
    assert.equal(String(url),"https://api.cakto.com.br/public_api/orders/tx/");
    assert.equal(new Headers(op?.headers).get("authorization"),"Bearer local-test");
    return Response.json(resposta);
  };
  const t=transporteQuarter({CAKTO_CLIENT_ID:"test-id",CAKTO_CLIENT_SECRET:"test-secret"},testFetch)!;
  const reconciliar=()=>confirmarPedidoPorId(p.id,{prisma:f.banco,agora:()=>AGORA,invalidarEntitlements:f.invalidar,
    snapshotQuarter:async(id)=>{assert.equal(id,p.id);return snap;},consultarQuarter:t.consultarPedido,
    notificarPrimeiroAcesso:async()=>assert.fail("no e-mail"),enviarPurchaseMeta:async()=>assert.fail("no analytics")});
  const direito=(a:any[])=>resolverEntitlements({agora:AGORA,candidatas:a,planoPadrao:PLANO_GRATUITO}).direitos;
  const filme=(a:any[])=>decidirAnuncio({direitos:direito(a),tipo:"filme",temConcessao:false});
  await reconciliar();assert.equal(f.estado.pedido.status,"AGUARDANDO");assert.notEqual(filme([]).decisao,"permitido");
  for(const alteracao of [{amount:"24.90"},{baseAmount:"24.99"},{sck:"9".repeat(32)},{product:{id:"errado"}},
      {offer:{id:"errada"}},{offer_type:"bump"},{id:"outra"},{currency:"USD"},{paidAt:null}]) {
    resposta={...paid,...alteracao};
    await reconciliar();assert.equal(f.estado.pedido.assinatura,null);
  }
  resposta=paid;
  await reconciliar();
  const a=f.estado.pedido.assinatura;
  assert.equal(f.estado.pedido.status,"PAGO");
  assert.deepEqual([a.userId,a.planoId,a.pedidoId,a.status],[conta.id,PLANO_QUARTER,p.id,"ATIVA"]);
  const semAds={...PLANO_GRATUITO,id:PLANO_QUARTER,anunciosObrigatorios:false};
  assert.deepEqual(filme([{...a,plano:semAds}]),{decisao:"permitido",via:"sem_anuncios"});
  assert.notEqual(filme([]).decisao,"permitido");
  await reconciliar();assert.equal(f.estado.pedido.assinatura,a);assert.deepEqual(f.invalidacoes,[conta.id]);
  assert.equal(evidenciaQuarter({...snap,transacaoId:"tx",referencia:ref},paid).ok,true);
});

test("todo motivo de revisão é aceito pela regra do banco", () => {
  const sql = readFileSync("prisma/migrations/20261225_revisao_motivo_criacao_incerta/migration.sql", "utf8");
  for (const motivo of Object.keys(MOTIVOS_DE_REVISAO)) assert.ok(sql.includes(`'${motivo}'`), motivo);
});

test("QR aberto de outro plano não trava a compra", async () => {
  let where: any;
  const tx: any = { $executeRaw: async () => 0, $queryRaw: async () => [],
    planoPreco: { findUnique: async () => ({ planoId: "seja-premium", ativo: false, duracaoDias: 90, duracaoMeses: null, precoCentavos: 2490, moeda: "BRL",
      plano: { ativo: true, anunciosObrigatorios: false, cortesNivel: "nenhum" } }) },
    pedidoPagamento: { findFirst: async (q: any) => { where = q.where; return { id: "p" }; } } };
  await repoQuarter({ $transaction: async (f: any) => f(tx) } as any).reservar({ userId: "u", referencia: "r", snapshot: {} as any });
  const [mesmo, qualquer] = where.OR;
  assert.deepEqual(mesmo, { planoPrecoId: PRECO_QUARTER, status: "AGUARDANDO" });
  assert.ok(!qualquer.status.in.includes("AGUARDANDO"));
});
