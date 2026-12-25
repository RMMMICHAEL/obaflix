import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { negarContaEmTeste } from "../billing/bloqueioTeste";

const env = { OBAFLIX_BLOQUEIO_TESTE_CONTAS: "conta-a, conta-b" };
const com = (ativa: boolean) => async () => ({ assinatura: { ativa } });
const nuncaConsulta = async () => assert.fail("não deveria consultar direitos");

test("bloqueio de teste só vale para conta listada e sem plano", async () => {
  assert.equal(await negarContaEmTeste("conta-a", nuncaConsulta, {}), null);
  assert.equal(await negarContaEmTeste("outra", nuncaConsulta, env), null);
  assert.equal(await negarContaEmTeste("", nuncaConsulta, { OBAFLIX_BLOQUEIO_TESTE_CONTAS: "" }), null);
  assert.equal(await negarContaEmTeste("conta-b", com(true), env), null);
  const negada = await negarContaEmTeste("conta-b", com(false), env);
  assert.equal(negada!.status, 403);
  assert.equal((await negada!.json()).codigo, "assinatura_necessaria");
  const falha = await negarContaEmTeste("conta-a", async () => { throw Error("banco"); }, env);
  assert.equal(falha!.status, 503);
});

test("as três portas de reprodução do app chamam o bloqueio", () => {
  for (const rota of ["playback/authorize", "player/fontes", "player/fonte-nativa"])
    assert.match(readFileSync(`src/app/api/${rota}/route.ts`, "utf8"), /await negarContaEmTeste\(userId/, rota);
});
