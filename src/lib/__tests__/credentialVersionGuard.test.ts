import test from "node:test";
import assert from "node:assert/strict";
import { credencialAtual } from "../credentialVersionGuard";
test("disabled rollout does not read the database and rejects malformed claims", async () => {
  const deps = { enforced: false, read: async () => assert.fail("unexpected read") };
  assert.equal(await credencialAtual("u", undefined, deps), true);
  assert.equal(await credencialAtual("u", -1, deps), false);
});
test("enforced versions reject stale and missing accounts, unavailable store and malformed claims", async () => {
  const deps = { enforced: true, read: async () => ({ credentialVersion: 1 }) };
  assert.equal(await credencialAtual("u", undefined, deps), false);
  assert.equal(await credencialAtual("u", 0, deps), false);
  assert.equal(await credencialAtual("u", 1, deps), true);
  assert.equal(await credencialAtual("u", 2, deps), false);
  assert.equal(await credencialAtual("u", 1, { ...deps, read: async () => null }), false);
  assert.equal(await credencialAtual("u", 1, { ...deps, read: async () => { throw Error("unavailable"); } }), false);
  assert.equal(await credencialAtual("u", undefined, { ...deps, read: async () => ({ credentialVersion: 0 }) }), true);
});
