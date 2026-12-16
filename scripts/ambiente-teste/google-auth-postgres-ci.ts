import assert from "node:assert/strict";
import { prisma } from "../../src/lib/prisma";
import { migrarContaGmailPrisma } from "../../src/lib/googleLegacyMigrationPrisma";
import { credencialAtual } from "../../src/lib/credentialVersionGuard";

const url = "postgresql://ci:ci@127.0.0.1:5432/obaflix_auth_ci?schema=public";
if (process.env.CI !== "true" || process.env.OBAFLIX_AUTH_POSTGRES_CI !== "true" ||
    process.env.DATABASE_URL !== url || process.env.DIRECT_URL !== url) {
  throw new Error("Only the disposable CI database may run this test.");
}
const uid = "legacy-ci";
const email = "synthetic.obaflix.ci@gmail.com";
const perfil = { sub: "123456789012345678901", email, emailVerificado: true, dominioGerenciado: false };
async function main() {
  assert.equal((await prisma.user.findUniqueOrThrow({where:{id:uid}})).credentialVersion,0);
  const device = await prisma.tvDevice.create({data:{userId:uid,nome:"Synthetic TV",fingerprint:"a".repeat(64)}});
  const refresh = await prisma.tvRefreshToken.create({data:{deviceId:device.id,tokenHash:"a".repeat(64),familia:"synthetic",expiraEm:new Date(Date.now()+3600000)}});
  assert.equal(refresh.credentialVersion,0);
  await prisma.watchHistory.create({data:{userId:uid,conteudoId:"synthetic-title",conteudoTipo:"filme",progressoSeg:111}});
  await prisma.watchlist.create({data:{userId:uid,conteudoId:"synthetic-title",conteudoTipo:"filme"}});
  await prisma.like.create({data:{userId:uid,conteudoId:"synthetic-title",conteudoTipo:"filme",valor:1}});
  await prisma.plano.create({data:{id:"synthetic-premium",nome:"Synthetic Premium",anunciosObrigatorios:false}});
  const subscription = await prisma.assinatura.create({data:{userId:uid,planoId:"synthetic-premium",status:"ATIVA",origem:"cortesia",iniciaEm:new Date(),terminaEm:new Date(Date.now()+86400000)}});
  const attempts = await Promise.all([migrarContaGmailPrisma(perfil,"public"),migrarContaGmailPrisma(perfil,"public")]);
  assert.equal(attempts.filter(r=>r.ok).length,1);
  const row = await prisma.user.findUniqueOrThrow({where:{id:uid}});
  assert.equal(row.googleSub,perfil.sub);
  assert.equal(row.senhaHash,null);
  assert.equal(row.credentialVersion,1);
  assert.equal(await prisma.user.count({where:{email}}),1);
  assert.equal(await prisma.watchHistory.count({where:{userId:uid,progressoSeg:111}}),1);
  assert.equal(await prisma.watchlist.count({where:{userId:uid}}),1);
  assert.equal(await prisma.like.count({where:{userId:uid}}),1);
  assert.deepEqual(await prisma.assinatura.findUniqueOrThrow({where:{id:subscription.id}}),subscription);
  assert.ok((await prisma.tvRefreshToken.findUniqueOrThrow({where:{id:refresh.id}})).revogadoEm);
  assert.equal(await credencialAtual(uid,undefined,{enforced:true}),false);
  assert.equal(await credencialAtual(uid,0,{enforced:true}),false);
  assert.equal(await credencialAtual(uid,1,{enforced:true}),true);
  console.log("PASS: actual PostgreSQL migration, concurrent linking, preserved account/content/subscription and revoked credentials");
  // A unique-sub conflict must roll back without touching the second user's credentials.
  const other = await prisma.user.create({data:{email:"synthetic.other.ci@gmail.com",senhaHash:"synthetic-hash"}});
  const conflict = await migrarContaGmailPrisma({...perfil,email:other.email},"public");
  assert.equal(conflict.ok,false);
  assert.deepEqual(await prisma.user.findUniqueOrThrow({where:{id:other.id}}),other);
  // A refresh-row write failure aborts the whole transaction, including the user update.
  const tv = await prisma.tvDevice.create({data:{userId:other.id,nome:"Synthetic rollback",fingerprint:"b".repeat(64)}});
  await prisma.tvRefreshToken.create({data:{deviceId:tv.id,tokenHash:"b".repeat(64),familia:"rollback",expiraEm:new Date(Date.now()+3600000)}});
  await prisma.$executeRawUnsafe("CREATE FUNCTION ci_reject_refresh_update() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic rollback'; END; $$");
  await prisma.$executeRawUnsafe('CREATE TRIGGER ci_reject_refresh_update BEFORE UPDATE ON "TvRefreshToken" FOR EACH ROW EXECUTE FUNCTION ci_reject_refresh_update()');
  await assert.rejects(migrarContaGmailPrisma({...perfil,sub:"123456789012345678902",email:other.email},"public"));
  assert.deepEqual(await prisma.user.findUniqueOrThrow({where:{id:other.id}}),other);
  console.log("PASS: unique-sub conflict and real transaction rollback");
}
main().finally(()=>prisma.$disconnect()).catch(e=>{console.error(e);process.exitCode=1;});
