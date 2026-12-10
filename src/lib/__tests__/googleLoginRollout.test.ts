import test from "node:test";
import assert from "node:assert/strict";
import { migracaoGmailEmHomologacao, resolverGoogleComMigracao } from "../googleLoginRollout";
import type { RepoUsuarios, PerfilGoogle, UsuarioGoogle } from "../googleSignIn";
const perfil: PerfilGoogle = { sub: "1234567890123456789", email: "pessoa@gmail.com", emailVerificado: true, dominioGerenciado: false };
const conta: UsuarioGoogle = { id: "old", email: perfil.email, nome: null, avatar: null, role: "user", googleSub: null, temSenha: true, credentialVersion: 0 };
const repo: RepoUsuarios = {
  porGoogleSub: async () => null, porEmail: async () => conta, porId: async () => conta,
  criar: async () => assert.fail("duplicate account"), vincularSub: async () => assert.fail("unverified direct link"),
};
test("automatic migration requires all switches and preview, never production", () => {
  const env = { VERCEL_ENV: "preview", OBAFLIX_AMBIENTE: "teste", OBAFLIX_CREDENTIAL_VERSION_ENFORCED: "true", OBAFLIX_GOOGLE_LEGACY_MIGRATION_ENABLED: "true",
    OBAFLIX_TESTE_DATABASE_URL_UNPOOLED: "postgresql://u:p@ep-test.neon.tech/db",
    DATABASE_URL: "postgresql://u:p@ep-test-pooler.neon.tech/db", DIRECT_URL: "postgresql://u:p@ep-test.neon.tech/db",
    OBAFLIX_TESTE_KV_REST_API_URL: "https://test.upstash.io", OBAFLIX_TESTE_KV_REST_API_TOKEN: "fake-test",
    UPSTASH_REDIS_REST_URL: "https://test.upstash.io", UPSTASH_REDIS_REST_TOKEN: "fake-test",
  };
  assert.equal(migracaoGmailEmHomologacao(env),true);
  for (const key of Object.keys(env)) assert.equal(migracaoGmailEmHomologacao({...env,[key]:"false"}),false);
  assert.equal(migracaoGmailEmHomologacao({...env,VERCEL_ENV:"production"}),false);
});
test("disabled rollout preserves legacy policy without writes", async () => {
  assert.deepEqual(await resolverGoogleComMigracao(repo,perfil,"public",{}, {habilitada:false,migrar:async()=>assert.fail("unexpected migration")}),{ok:false,motivo:"vincular_exige_senha"});
});
test("verified successful migration returns the same account and new generation", async () => {
  const r = await resolverGoogleComMigracao(repo,perfil,"public",{}, {
    habilitada:true,migrar:async()=>({ok:true,usuario:{...conta,googleSub:perfil.sub,temSenha:false,credentialVersion:1}}),
  });
  assert.ok(r.ok);
  assert.equal(r.usuario.id,conta.id);
  assert.equal(r.usuario.credentialVersion,1);
  assert.equal(r.acao,"vinculada");
});
test("unverified identity never invokes migration", async () => {
  assert.deepEqual(await resolverGoogleComMigracao(repo,{...perfil,emailVerificado:false},"public",{}, {habilitada:true,migrar:async()=>assert.fail("unexpected migration")}),{ok:false,motivo:"email_nao_verificado"});
});
