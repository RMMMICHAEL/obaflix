import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { PLANO_QUARTER, PRECO_QUARTER, precosAvulsos, type RepositorioQuarter, type Snapshot } from "./premiumQuarterCakto";
import { abrirRevisao, travarContaParaCobranca } from "./revisao";

export async function precoQuarterHabilitado(banco: typeof prisma = prisma, precoId = PRECO_QUARTER): Promise<boolean> {
  const preco = precosAvulsos.get(precoId);
  if (!preco) return false;
  const p=await banco.planoPreco.findUnique({where:{id:precoId},
    select:{planoId:true,ativo:true,duracaoDias:true,duracaoMeses:true,precoCentavos:true,moeda:true,
      plano:{select:{ativo:true,anunciosObrigatorios:true,cortesNivel:true}}}});
  return !!p && p.planoId===PLANO_QUARTER && !p.ativo && p.plano.ativo
    && !p.plano.anunciosObrigatorios && p.plano.cortesNivel==="nenhum"
    && p.moeda==="BRL" && p.precoCentavos===preco.base
    && p.duracaoDias===preco.duracaoDias && p.duracaoMeses===preco.duracaoMeses;
}

export async function contaElegivelQuarter(userId: string, banco: typeof prisma = prisma) {
  const [conta, ativo, revisao] = await Promise.all([
    banco.user.findUnique({where:{id:userId},select:{id:true}}),
    banco.assinatura.findFirst({where:{userId,status:"ATIVA",terminaEm:{gt:new Date()},plano:{cortesNivel:"nenhum"}},select:{id:true}}),
    banco.revisaoPagamento.findFirst({where:{userId,status:"PENDENTE"},select:{id:true}})
  ]);
  return !!conta && !ativo && !revisao;
}

export function repoQuarter(banco:typeof prisma = prisma, agora:()=>Date=()=>new Date(), precoId=PRECO_QUARTER,
  vincular?: (tx: Prisma.TransactionClient, id: string) => Promise<void>):RepositorioQuarter {
  return {
    async reservar(p) {
      // Shared per-account advisory lock with the legacy creator and review.
      // Read-committed obtains a fresh snapshot after waiting for the lock.
      return banco.$transaction(async tx=>{
        await travarContaParaCobranca(tx,p.userId);
        const preco = precosAvulsos.get(precoId);
        if (!preco || !await precoQuarterHabilitado(tx as unknown as typeof prisma,precoId)) return null;
        const pendente=await tx.pedidoPagamento.findFirst({
          // QR aberto só trava o mesmo plano: quem troca de plano antes de pagar não fica preso.
          where:{userId:p.userId,OR:[
            {planoPrecoId:precoId,status:"AGUARDANDO"},
            {planoPrecoId:{in:[...precosAvulsos.keys()]},status:{in:["CRIADO","CONFIRMANDO","REVISAO_MANUAL"]}}
          ]},select:{id:true}
        });
        if(pendente) return {id:pendente.id,criou:false};
        const conflito = await tx.revisaoPagamento.findFirst({where:{userId:p.userId,status:"PENDENTE"},select:{id:true}});
        if(conflito) return null;
        const atual=await tx.assinatura.findFirst({
          where:{userId:p.userId,status:"ATIVA",terminaEm:{gt:agora()},plano:{cortesNivel:"nenhum"}},select:{id:true}
        });
        if(atual) return null; // Only a new membership; renewals/upgrades not implemented.
        const pedido=await tx.pedidoPagamento.create({data:{
          userId:p.userId,planoId:PLANO_QUARTER,planoPrecoId:precoId,provedor:"cakto",
          status:"CRIADO",valorCentavos:p.snapshot.base,valorPlanoCentavos:p.snapshot.base,moeda:"BRL",
          duracaoDias:preco.duracaoDias,duracaoMeses:preco.duracaoMeses,
          refExterna:p.referencia,operacao:"nova"
        },select:{id:true}});
        await tx.$executeRaw`INSERT INTO "PremiumQuarterCaktoSnapshot"
          ("pedidoId","produtoId","ofertaId","base","total")
          VALUES (${pedido.id}, ${p.snapshot.produtoId}, ${p.snapshot.ofertaId}, ${p.snapshot.base}, ${p.snapshot.total})`;
        if (vincular) await vincular(tx, pedido.id);
        return {id:pedido.id,criou:true};
      });
    },
    async registrar(p, transacaoId, expiraEm) {
      const resultado=await banco.pedidoPagamento.updateMany({where:{
        id:p.id,planoPrecoId:precoId,userId:p.userId,refExterna:p.referencia,provedor:"cakto",status:"CRIADO",transacaoId:null
      },data:{transacaoId,expiraEm,status:"AGUARDANDO"}});
      return resultado.count===1;
    },
    async revisar(p) {
      await banco.$transaction(async tx=>{
        await travarContaParaCobranca(tx,p.userId);
        const resultado=await tx.pedidoPagamento.updateMany({where:{id:p.id,planoPrecoId:precoId,refExterna:p.referencia, status:"CRIADO"},data:{status:"REVISAO_MANUAL"}});
        if(resultado.count===1) await abrirRevisao(tx,{pedidoId:p.id,userId:p.userId,motivo:"criacao_resultado_incerto"});
      });
    }
  };
}

export async function snapshotDoPedido(pedidoId:string,banco:typeof prisma=prisma):Promise<Snapshot|null> {
  const s=await banco.$queryRaw<Snapshot[]>`SELECT "produtoId","ofertaId","base","total"
    FROM "PremiumQuarterCaktoSnapshot" WHERE "pedidoId"=${pedidoId}`;
  return s[0] ?? null;
}
