import { test } from "node:test";
import assert from "node:assert/strict";
import { episodioNoGrupo, projetarGrupos } from "../serieGrupos";
import { estruturaDoCatalogo, resolveEpisodeCoordinates } from "../episodeCoordinates";
import { REGRAS_COORDENADA } from "../episodeCoordinateRules";

// Fixture dos metadados confirmados em 14/12: Webcine anime 3827, TMDB 46298, 2011.
const webcine = [62, 74, 12].flatMap((total, i) => {
  const inicio = [0, 62, 136][i];
  return Array.from({ length: total }, (_, n) => ({ season: i + 1, episode: inicio + n + 1 }));
});
const catalogo: Array<{ id: string; temporada: number; numeroEp: number }> = [];
let inicio = 0;
for (const [i, total] of [26, 12, 20, 17, 61, 12].entries()) {
  for (let n = 1; n <= total; n++) {
    catalogo.push({ id: `abs-${inicio + n}`, temporada: i + 1, numeroEp: inicio + n });
    if (i > 0) catalogo.push({ id: `alias-${inicio + n}`, temporada: i + 1, numeroEp: n });
  }
  inicio += total;
}

test("Webcine: todos os absolutos e aliases precedem a coordenada aprendida, inclusive bordas", () => {
  const estrutura = estruturaDoCatalogo(catalogo, 6);
  for (const linha of catalogo) {
    const absoluto = Number(linha.id.split("-")[1]);
    const [primeira] = resolveEpisodeCoordinates({
      tmdbId: "46298", provider: "webcine", season: linha.temporada, episode: linha.numeroEp,
      estrutura, regras: REGRAS_COORDENADA, aprendida: "canonical",
    });
    assert.deepEqual({ season: primeira.season, episode: primeira.episode }, webcine[absoluto - 1], linha.id);
  }
  assert.deepEqual([62, 63, 136, 137].map(n => webcine[n - 1]), [
    { season: 1, episode: 62 }, { season: 2, episode: 63 },
    { season: 2, episode: 136 }, { season: 3, episode: 137 },
  ]);
});

test("projecao: 62/74/12, 148 identidades unicas, 122 aliases preservados sem mutacao", () => {
  const antes = structuredClone(catalogo);
  const resultado = projetarGrupos("46298", catalogo)!;
  assert.deepEqual(resultado.grupos, [1, 2, 3]);
  assert.deepEqual(resultado.grupos.map(g => resultado.episodios.filter(e => e.grupo === g).length), [62, 74, 12]);
  assert.equal(new Set(resultado.episodios.map(e => e.id)).size, 148);
  assert.equal(resultado.episodios.flatMap(e => e.idsAlias).length, 122);
  for (const [i, ep] of resultado.episodios.entries()) {
    const original = catalogo.find(e => e.id === ep.id)!;
    assert.equal(ep.id, `abs-${i + 1}`);
    assert.equal(ep.temporada, original.temporada);
    assert.equal(ep.numeroEp, original.numeroEp);
    assert.equal(ep.grupo, webcine[i].season);
    assert.equal(ep.numeroNoGrupo, i + 1 - [0, 62, 136][ep.grupo - 1]);
    if (i >= 26) {
      const alias = catalogo.find(e => e.id === `alias-${i + 1}`)!;
      assert.deepEqual(ep.idsAlias, [alias.id]);
      assert.deepEqual(ep.coordsAlias, [{ temporada: alias.temporada, numeroEp: alias.numeroEp }]);
    }
  }
  assert.deepEqual(catalogo, antes);
});

test("outros titulos e catalogo incompleto ficam intactos", () => {
  assert.equal(projetarGrupos("outro", catalogo), null);
  assert.equal(projetarGrupos("46298", catalogo.filter(e => !e.id.endsWith("-63"))), null);
});

test("clique Electron: T1E28 e T2E28 têm identidades distintas e aliases mantêm o rótulo", () => {
  const antes = structuredClone(catalogo);
  const projecao = projetarGrupos("46298", catalogo)!;
  for (const [abs, grupo, posicao, temporada] of [[28, 1, 28, 2], [90, 2, 28, 5], [62, 1, 62, 4], [63, 2, 1, 4], [136, 2, 74, 5], [137, 3, 1, 6]]) {
    const clicado = projecao.episodios.find(ep => ep.grupo === grupo && ep.numeroNoGrupo === posicao)!;
    assert.equal(clicado.id, `abs-${abs}`);
    assert.equal(`/assistir/serie/21040/t${clicado.temporada}/ep${clicado.numeroEp}`, `/assistir/serie/21040/t${temporada}/ep${abs}`);
    for (const id of [clicado.id, ...clicado.idsAlias]) {
      const rotulo = episodioNoGrupo(projecao, id)!;
      assert.equal(rotulo.grupo, grupo);
      assert.equal(rotulo.numeroNoGrupo, posicao);
    }
  }
  assert.equal(episodioNoGrupo(null, "abs-28"), undefined);
  assert.deepEqual(catalogo, antes);
});
