import { NextRequest, NextResponse } from "next/server";
import { ehClientePlay } from "@/config/play";
import { getUserFromRequest } from "@/lib/authSession";
import { confirmarPedidoPorId } from "@/lib/billing/confirmacao";
import { getRedis } from "@/lib/redis";
import { prisma } from "@/lib/prisma";
import { checkRateLimit, clientIp, headerMatchesHost, readJsonBody } from "@/lib/requestSecurity";
import { criarQuarter, snapshotQuarter, snapshotNovo, transporteQuarter, PRECO_ANUAL, PRECO_MENSAL, PRECO_QUARTER, precosAvulsos, type PlanoAvulso, type Snapshot } from "@/lib/billing/premiumQuarterCakto";
import { precoQuarterHabilitado, repoQuarter, contaElegivelQuarter } from "@/lib/billing/premiumQuarterRepo";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const json=(body:Record<string,unknown>,status=200)=>NextResponse.json(body,
  {status,headers:{"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
const desligado=()=>json({disponivel:false},404);
const indisponivel=()=>json({erro:"cobranca_indisponivel"},503);
const chaveQr=(pedidoId:string)=>"premium-pix:qr:"+pedidoId;

function handlers(deps = {
  env: process.env, banco: prisma, usuario: getUserFromRequest,
  limitar: checkRateLimit, transporte: transporteQuarter,
  preco: precoQuarterHabilitado, repo:repoQuarter, elegivel:contaElegivelQuarter,
  confirmar:confirmarPedidoPorId as (id:string)=>Promise<unknown>,
  guardado:{ get:(k:string)=>getRedis().get(k), set:(k:string,v:string,ex:number)=>getRedis().set(k,v,{ex}) },
}) {
  function bloqueado(req: NextRequest) {
    return (ehClientePlay(req.headers.get("user-agent")) && deps.env.OBAFLIX_PIX_NO_PLAY !== "true") || (!snapshotQuarter(deps.env) && !snapshotNovo("anual",deps.env) && !snapshotNovo("mensal",deps.env));
  }
  function oferta(plano: unknown): { snap: Snapshot; plano: PlanoAvulso; precoId: string } | null {
    if (plano === undefined || plano === null || plano === "trimestral") {
      const snap = snapshotQuarter(deps.env);
      return snap && { snap, plano: "trimestral", precoId: PRECO_QUARTER };
    }
    if (plano !== "anual" && plano !== "mensal") return null;
    const snap = snapshotNovo(plano,deps.env);
    return snap && { snap, plano, precoId: plano === "anual" ? PRECO_ANUAL : PRECO_MENSAL };
  }
  async function autorizar(req:NextRequest) {
    const u=await deps.usuario(req);
    if (!u || u.origem !== "cookie") return null;
    return u;
  }
  return {
    async GET(req:NextRequest) {
      if (bloqueado(req)) return desligado();
      try {
        const u=await autorizar(req);
        if(!u) return json({disponivel:false},401);
        const selecao=oferta(req.nextUrl.searchParams.get("plano"));
        if (!selecao || !deps.transporte(deps.env) || !await deps.preco(deps.banco,selecao.precoId) || !await deps.elegivel(u.userId,deps.banco)) return desligado();
        const { snap, plano } = selecao;
        return json({disponivel:true,plano,valorPlanoCentavos:snap.base,taxaPagamentoCentavos:snap.total-snap.base,
          valorCentavos:snap.total,moeda:"BRL", ...(plano !== "trimestral" ? { metodo: "pix" } : {})});
      } catch { return indisponivel(); }
    },
    async POST(req:NextRequest) {
      if (bloqueado(req)) return desligado();
      const origin=req.headers.get("origin"), host=req.headers.get("host");
      if (origin && (!host || !headerMatchesHost(origin,host))) return json({erro:"origem_invalida"},403);
      if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json") return json({erro:"tipo_invalido"},415);
      let body:Record<string,unknown>;
      try {
        body=await readJsonBody(req,1024);
        if(!body || typeof body!=="object" || Array.isArray(body) || !Object.keys(body).every(k=>
          ["nome","documento","telefone"].includes(k) || ((body.plano === "anual" || body.plano === "mensal") && k === "valorCentavos") || (k === "plano" && typeof body.plano === "string")))
          return json({erro:"dados_invalidos"},400);
      } catch { return json({erro:"dados_invalidos"},400); }
      try {
        const u=await autorizar(req);
        if(!u) return json({erro:"nao_autenticado"},401);
        const selecao=oferta(body.plano), provider=deps.transporte(deps.env);
        if(!selecao) return desligado();
        const { snap, plano, precoId } = selecao;
        if(plano !== "trimestral" && body.valorCentavos !== snap.total) return json({erro:"cotacao_alterada"},409);
        if(!provider || !await deps.preco(deps.banco,precoId)) return indisponivel();
        // Quem fechou o QR recebe o mesmo de volta; vencido é conferido no provedor para não travar a conta.
        const aberto=await deps.banco.pedidoPagamento.findFirst({where:{userId:u.userId,status:"AGUARDANDO",planoPrecoId:{in:[...precosAvulsos.keys()]}},
          select:{id:true,planoPrecoId:true,expiraEm:true}});
        if(aberto?.expiraEm && aberto.expiraEm <= new Date()) {
          if((await deps.limitar("premium-qr:exp:"+aberto.id,6,60)).allowed) await deps.confirmar(aberto.id);
        }
        else if(aberto && aberto.planoPrecoId === precoId) {
          const salvo=await deps.guardado.get(chaveQr(aberto.id));
          if(salvo) return json(JSON.parse(salvo),201);
        }
        // Sem dados do pagador é só consulta de Pix aberto: não cria nem gasta limite.
        if(body.nome===undefined) return desligado();
        const limites=await Promise.all([deps.limitar("premium-qr:user:"+u.userId,5,3600),deps.limitar("premium-qr:ip:"+clientIp(req),20,3600)]);
        if(limites.some(l=>!l.allowed)) return json({erro:"limite"},429);
        const conta=await deps.banco.user.findUnique({where:{id:u.userId},select:{id:true,nome:true,email:true}});
        if(!conta) return json({erro:"nao_autenticado"},401);
        const result=await criarQuarter(conta,body,snap,{repositorio:deps.repo(deps.banco,undefined,precoId),criarPagamento:provider.criarPagamento},plano);
        if(result.erro) return json(result,result.erro==="dados_invalidos"?400:result.erro==="pedido_bloqueado"?409:502);
        const segundos=Math.floor((Date.parse(result.expiraEm!)-Date.now())/1000);
        // Falhar ao guardar não pode esconder um Pix já criado.
        if(segundos>0) await deps.guardado.set(chaveQr(result.pedidoId!),JSON.stringify(result),segundos).catch(()=>{});
        return json(result,201);
      } catch { return indisponivel(); }
    }
  };
}
const padrao=handlers();
export const GET=Object.assign(padrao.GET,{createForTest:handlers});
export const POST=Object.assign(padrao.POST,{createForTest:handlers});
