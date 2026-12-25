import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { negarSemPlano } from "../billing/bloqueioAssinante";

const env = { OBAFLIX_BLOQUEIO_TESTE_CONTAS: "conta-a, conta-b" };
const geral = { ASSINATURA_OBRIGATORIA: "true" };
const com = (ativa: boolean, filmes = true) => async () => ({ assinatura: { ativa }, direitos: { filmes, series: filmes } });
const nuncaConsulta = async () => assert.fail("não deveria consultar direitos");

test("sem variável nada muda; lista vale só para quem está nela", async () => {
  assert.equal(await negarSemPlano("conta-a", nuncaConsulta, {}), null);
  assert.equal(await negarSemPlano("outra", nuncaConsulta, env), null);
  assert.equal(await negarSemPlano("conta-b", com(true), env), null);
  assert.equal((await negarSemPlano("conta-b", com(false), env))!.status, 403);
});

test("bloqueio geral: só passa plano ativo que dá filmes ou séries; erro fecha", async () => {
  assert.equal(await negarSemPlano("qualquer", com(true), geral), null);
  const negada = await negarSemPlano("qualquer", com(false), geral);
  assert.equal(negada!.status, 403);
  assert.equal((await negada!.json()).codigo, "assinatura_necessaria");
  assert.equal((await negarSemPlano("so-cortes", com(true, false), geral))!.status, 403);
  assert.equal((await negarSemPlano("x", async () => { throw Error("banco"); }, geral))!.status, 503);
});

test("todas as portas de reprodução chamam o bloqueio", () => {
  for (const rota of ["playback/authorize", "player/fontes", "player/fonte-nativa", "player/token", "player/extract", "canais/[id]/play"])
    assert.match(readFileSync(`src/app/api/${rota}/route.ts`, "utf8"), /await negarSemPlano\(/, rota);
});
