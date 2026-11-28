import test from "node:test";
import assert from "node:assert/strict";
import { credencialDaVersaoAtual, proximaVersaoCredencial, versaoCredencial, MAX_CREDENTIAL_VERSION } from "../credentialVersion";
test("legacy credentials belong to generation zero only", () => {
  assert.equal(credencialDaVersaoAtual(undefined, 0), true);
  assert.equal(credencialDaVersaoAtual(undefined, 1), false);
  assert.equal(credencialDaVersaoAtual(0, 1), false);
  assert.equal(credencialDaVersaoAtual(1, 1), true);
  assert.equal(credencialDaVersaoAtual(2, 1), false);
  assert.equal(credencialDaVersaoAtual(undefined, undefined), false);
});
test("invalid and overflowed generations fail closed", () => {
  for (const value of [null, -1, 1.5, "1", NaN, Infinity, MAX_CREDENTIAL_VERSION + 1, {}]) {
    assert.equal(versaoCredencial(value), null);
    assert.equal(credencialDaVersaoAtual(value, 0), false);
    assert.equal(credencialDaVersaoAtual(0, value), false);
    assert.equal(proximaVersaoCredencial(value), null);
  }
  assert.equal(proximaVersaoCredencial(0), 1);
  assert.equal(proximaVersaoCredencial(MAX_CREDENTIAL_VERSION), null);
  assert.equal(proximaVersaoCredencial(undefined), null);
});
