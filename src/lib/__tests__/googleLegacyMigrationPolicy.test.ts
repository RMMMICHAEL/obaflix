import test from "node:test";
import assert from "node:assert/strict";
import { elegivelMigracaoGmail } from "../googleLegacyMigrationPolicy";
import type { PerfilGoogle, UsuarioGoogle } from "../googleSignIn";
const perfil: PerfilGoogle = { sub: "1234567890123456789", email: "pessoa@gmail.com", emailVerificado: true, dominioGerenciado: false };
const conta: UsuarioGoogle = { id: "existing", email: "pessoa@gmail.com", nome: null, avatar: null, role: "user", googleSub: null, temSenha: true };
test("verified consumer Gmail exact match is a candidate, with no account mutation", () => {
  assert.equal(elegivelMigracaoGmail(perfil, conta, "public"), true);
  assert.equal(elegivelMigracaoGmail({ ...perfil, email: "PESSOA@gmail.com" }, conta, "public"), true);
  assert.equal(conta.googleSub, null);
  assert.equal(conta.temSenha, true);
});
test("never auto-migrate privileged, already linked or non-legacy accounts", () => {
  assert.equal(elegivelMigracaoGmail(perfil, { ...conta, role: "admin" }, "public"), false);
  assert.equal(elegivelMigracaoGmail(perfil, conta, "admin"), false);
  assert.equal(elegivelMigracaoGmail(perfil, { ...conta, googleSub: "9999999999999" }, "public"), false);
  assert.equal(elegivelMigracaoGmail(perfil, { ...conta, temSenha: false }, "public"), false);
});
test("reject missing ownership evidence, Workspace, external address and Gmail alias matches", () => {
  assert.equal(elegivelMigracaoGmail({ ...perfil, emailVerificado: false }, conta, "public"), false);
  assert.equal(elegivelMigracaoGmail({ ...perfil, dominioGerenciado: true }, conta, "public"), false);
  assert.equal(elegivelMigracaoGmail({ ...perfil, sub: "notvalid" }, conta, "public"), false);
  for (const email of ["pessoa@example.com", "pessoa@gmail.com.evil.example", "pessoa+tag@gmail.com", "pes.soa@gmail.com", "pessoa@googlemail.com"]) {
    assert.equal(elegivelMigracaoGmail({ ...perfil, email }, conta, "public"), false);
  }
  assert.equal(elegivelMigracaoGmail({ ...perfil, email: "pessoa@example.com" }, { ...conta, email: "pessoa@example.com" }, "public"), false);
});
