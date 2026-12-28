import test from "node:test";
import assert from "node:assert/strict";
import { vincularGoogleNativo } from "../googleNativeLink";
import type { PerfilGoogle } from "../googleSignIn";
const perfil: PerfilGoogle = { sub: "123456789012345", email: "USER@gmail.com", emailVerificado: true, dominioGerenciado: false };
const conta = { id: "existing", email: "user@gmail.com", nome: null, avatar: null, role: "user", googleSub: null, temSenha: true, senhaHash: "mock-hash" };
type Ports = Parameters<typeof vincularGoogleNativo>[3];
const base: Ports = {
  porEmail: async email => { assert.equal(email, conta.email); return conta; },
  limitar: async id => { assert.equal(id, conta.id); return true; },
  conferir: async (password, hash) => password === "correct" && hash === conta.senhaHash,
  vincular: async (target, sub) => { assert.equal(target.id, conta.id); assert.equal(sub, perfil.sub); return true; },
};
test("verified Google + current password links the existing ID, without returning hash", async () => {
  const r = await vincularGoogleNativo(perfil, "correct", "public", base);
  assert.ok(r.ok);
  assert.equal(r.usuario.id, conta.id);
  assert.equal(r.usuario.googleSub, perfil.sub);
  assert.equal(r.acao, "vinculada");
  assert.equal("senhaHash" in r.usuario, false);
});
test("unverified email, wrong password, or another linked identity never write", async () => {
  const ports = { ...base, vincular: async () => assert.fail("must not link") };
  assert.equal((await vincularGoogleNativo({ ...perfil, emailVerificado: false }, "correct", "public", ports)).ok, false);
  assert.deepEqual(await vincularGoogleNativo(perfil, "wrong", "public", ports), { ok: false, motivo: "senha_incorreta" });
  assert.deepEqual(await vincularGoogleNativo(perfil, "correct", "public", { ...ports, porEmail: async () => ({ ...conta, googleSub: "different" }) }), { ok: false, motivo: "conflito_de_conta" });
  assert.equal((await vincularGoogleNativo(perfil, "correct", "admin", ports)).ok, false);
});
test("rate limit, missing account and CAS race fail closed; no duplicate user", async () => {
  assert.deepEqual(await vincularGoogleNativo(perfil, "correct", "public", { ...base, limitar: async () => false, conferir: async () => assert.fail("rate limited") }), { ok: false, motivo: "muitas_tentativas" });
  assert.deepEqual(await vincularGoogleNativo(perfil, "correct", "public", { ...base, porEmail: async () => null }), { ok: false, motivo: "conflito_de_conta" });
  assert.deepEqual(await vincularGoogleNativo(perfil, "correct", "public", { ...base, vincular: async () => false }), { ok: false, motivo: "conflito_de_conta" });
});
