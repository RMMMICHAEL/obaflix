import test from "node:test";
import assert from "node:assert/strict";
import { migrarContaGmailPrisma } from "../googleLegacyMigrationPrisma";
import type { PerfilGoogle } from "../googleSignIn";
const perfil: PerfilGoogle = { sub: "1234567890123456789", email: "test@gmail.com", emailVerificado: true, dominioGerenciado: false };
const original = { id: "synthetic", email: perfil.email, nome: null, avatar: null, role: "user", googleSub: null as string | null, senhaHash: "synthetic-hash" as string | null, credentialVersion: 0 };
function fake(marker = "teste", failRefresh = false) {
  let state = {...original};
  let writes = 0;
  const banco = { $transaction: async (fn: (tx: unknown) => Promise<unknown>, opts: {isolationLevel: string}) => {
    assert.equal(opts.isolationLevel,"Serializable");
    const pending = {...state};
    const result = await fn({
      $queryRaw: async () => [{ambiente:marker}],
      user: {
        findUnique: async () => ({...pending}),
        updateMany: async ({where,data}: {where: Partial<typeof original>; data: Partial<typeof original>}) => {
          for (const [k,v] of Object.entries(where)) assert.equal(pending[k as keyof typeof original],v);
          Object.assign(pending,data); writes++; return {count:1};
        },
      },
      tvRefreshToken: {updateMany: async ({where}: {where:{device:{userId:string};credentialVersion:{lt:number}}}) => {
        assert.equal(where.device.userId,original.id);
        assert.equal(where.credentialVersion.lt,1);
        if (failRefresh) throw Error("simulated refresh write failure");
        writes++; return {count:1};
      }},
    });
    state=pending;
    return result;
  }};
  return {banco: banco as never,state:()=>state,writes:()=>writes};
}
test("transaction preserves account ID and revokes its old credentials",async()=>{
  const f=fake();
  const r=await migrarContaGmailPrisma(perfil,"public",f.banco);
  assert.ok(r.ok);
  assert.equal(r.usuario.id,original.id);
  assert.equal(f.state().googleSub,perfil.sub);
  assert.equal(f.state().credentialVersion,1);
  assert.equal(f.state().senhaHash,null);
  assert.equal(f.writes(),2);
});
test("non-test database marker blocks all writes",async()=>{
  const f=fake("production");
  assert.deepEqual(await migrarContaGmailPrisma(perfil,"public",f.banco),{ok:false,motivo:"conflito"});
  assert.equal(f.writes(),0);
});
test("transaction failure does not commit changed account in simulated repository",async()=>{
  const f=fake("teste",true);
  await assert.rejects(migrarContaGmailPrisma(perfil,"public",f.banco));
  assert.deepEqual(f.state(),original);
});
