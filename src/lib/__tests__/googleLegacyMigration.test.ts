import test from "node:test";
import assert from "node:assert/strict";
import { migrarContaGmail, type ContaLegadaGoogle, type PortasMigracaoGoogle } from "../googleLegacyMigration";
import type { PerfilGoogle } from "../googleSignIn";
import { credencialDaVersaoAtual, MAX_CREDENTIAL_VERSION } from "../credentialVersion";
const perfil: PerfilGoogle = { sub: "1234567890123456789", email: "pessoa@gmail.com", emailVerificado: true, dominioGerenciado: false };
const conta: ContaLegadaGoogle = { id: "existing", email: "pessoa@gmail.com", nome: null, avatar: null, role: "user", googleSub: null, temSenha: true, credentialVersion: 0 };
test("atomic migration contract retains the user ID and invalidates legacy credentials", async () => {
  let state = { ...conta };
  const ports: PortasMigracaoGoogle = {
    porEmail: async () => ({ ...state }),
    migrar: async (expected, sub, next) => {
      if (expected.credentialVersion !== state.credentialVersion || state.googleSub !== null) return false;
      state = { ...state, googleSub: sub, temSenha: false, credentialVersion: next };
      return true;
    },
  };
  const [a,b] = await Promise.all([migrarContaGmail(perfil,"public",ports), migrarContaGmail(perfil,"public",ports)]);
  assert.equal([a,b].filter(x=>x.ok).length, 1);
  assert.equal(state.id, conta.id);
  assert.equal(state.googleSub, perfil.sub);
  assert.equal(state.temSenha, false);
  assert.equal(state.credentialVersion, 1);
  assert.equal(credencialDaVersaoAtual(undefined,state.credentialVersion),false);
  assert.equal(credencialDaVersaoAtual(1,state.credentialVersion),true);
});
test("no writes for conflicts, unverified identities, protected accounts or exhausted versions", async () => {
  const ports: PortasMigracaoGoogle = { porEmail: async ()=>conta, migrar: async ()=>assert.fail("unexpected write") };
  assert.equal((await migrarContaGmail({...perfil,emailVerificado:false},"public",ports)).ok,false);
  assert.equal((await migrarContaGmail(perfil,"admin",ports)).ok,false);
  assert.equal((await migrarContaGmail(perfil,"public",{...ports,porEmail:async()=>({...conta,credentialVersion:MAX_CREDENTIAL_VERSION})})).ok,false);
  assert.deepEqual(await migrarContaGmail(perfil,"public",{...ports,migrar:async()=>false}),{ok:false,motivo:"conflito"});
});
