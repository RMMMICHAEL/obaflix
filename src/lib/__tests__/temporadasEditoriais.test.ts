import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { colecoes, resolverColecao } from "../colecoesCatalogo";
import { caminhoTemporada, edicoes, resolverPartes, tituloTemporada } from "../temporadasEditoriais";

const serie = {
  id: "2337", titulo: "Dexter", tmdbId: "1405",
  episodios: [
    { temporada: 1, numeroEp: 1, titulo: "Piloto", urlDub: "fonte-privada", urlLeg: null },
    { temporada: 1, numeroEp: 2, titulo: "Dois", urlDub: "  ", urlLeg: null },
    { temporada: 1, numeroEp: 3, titulo: "Três", urlDub: null, urlLeg: "fonte-privada" },
  ],
};
const prisma = {
  serie: { findUnique: async () => serie },
  $queryRaw: async (query: { sql: string; values: unknown[] }) => {
    assert.ok(query.sql.includes('btrim(e."urlDub")') && query.sql.includes('btrim(e."urlLeg")'));
    assert.ok(query.sql.includes("LIMIT ? OFFSET ?"));
    if (query.values.at(-1) !== 0) return [];
    const numeros = query.sql.includes("GROUP BY") ? [undefined] : [1, 3];
    return numeros.map(numeroEp => ({ id: serie.id, titulo: serie.titulo, temporada: 1, numeroEp }));
  },
};
mock.module("@/lib/prisma", { namedExports: { prisma } });

test("coleções têm paginação canônica e separam filme, série, anime e idioma", () => {
  for (const c of colecoes) {
    const raiz = "/" + c.categoria + "/" + c.slug;
    assert.equal(resolverColecao(c.categoria, [c.slug])?.url(1), raiz);
    assert.equal(resolverColecao(c.categoria, [c.slug, "pagina", "2"])?.url(2), raiz + "/pagina/2");
    for (const n of ["-1", "0", "1", "02", "10001", "2.5"]) {
      assert.equal(resolverColecao(c.categoria, [c.slug, "pagina", n]), null);
    }
  }
  assert.equal(resolverColecao("filmes", ["novidades", "pagina", "101"])?.pagina, 101);
  assert.equal(resolverColecao("filmes", ["animes-dublados"]), null);
  assert.equal(resolverColecao("series", ["animes-dublados"])?.tipo, "anime");
  assert.equal(resolverColecao("filmes", ["legendados"])?.audio, "urlLeg");
});

test("uma URL por intenção e limites de publicação", () => {
  assert.equal(caminhoTemporada("2337", "Dexter", 1), "/serie/dexter--2337/temporada/1");
  assert.equal(caminhoTemporada("2337", "Dexter", 1, 1), "/serie/dexter--2337/temporada/1/episodio/1");
  assert.equal(tituloTemporada("Dexter", 1), "Assistir à 1ª temporada de Dexter online");
  assert.equal(tituloTemporada("Dexter", 1, 1), "Assistir Dexter online – Temporada 1, episódio 1");
  for (const path of ["", "01", "0", "2147483648", "1/1", "1/episodio/-1", "1/episodio/01", "1/pagina/1", "1/pagina/02", "1/episodio/0", "1/episodio/1/extra"]) {
    assert.equal(resolverPartes(path.split("/")), null);
  }
  assert.equal(resolverPartes(["2", "episodio", "13"])?.numero, 13);
  assert.equal(resolverPartes(["12", "pagina", "2"])?.pagina, 2);
  assert.equal(resolverPartes(["1", "episodio", "1"])?.numero, 1);
  assert.equal(new Set(Object.values(edicoes[0].resumos)).size, 12);
});

test("a ficha não carrega fontes para o cliente nem oferece episódios indisponíveis", async () => {
  const { carregarTemporada } = await import("../fichaTemporada");
  const ficha = await carregarTemporada(serie.id, 1);
  assert.equal(ficha?.edicao?.titulo, "Dexter");
  const anterior = serie.titulo;
  try {
    serie.titulo = "Outra série";
    const outra = await carregarTemporada(serie.id, 1);
    assert.equal(outra?.titulo, serie.titulo);
    assert.equal(outra?.edicao, undefined);
  } finally { serie.titulo = anterior; }
  assert.deepEqual(ficha?.episodios.map(e => [e.numero, e.dub, e.leg]), [[1, true, false], [3, false, true]]);
  assert.doesNotMatch(JSON.stringify(ficha), /fonte-privada|urlDub|urlLeg/);
});

test("sitemaps segmentados, sem player, data artificial ou páginas vazias", async () => {
  process.env.CONTENT_INDEXING_ENABLED = "true";
  const { GET } = await import("../../app/sitemap/[shard]/route");
  const get = (shard: string) => GET(new Request("https://example.org/"), { params: { shard } });
  const xml = await (await get("episodios-1.xml")).text();
  assert.equal(xml.split("<loc>").length - 1, 2);
  assert.ok(xml.includes("/temporada/1/episodio/1</loc>") && xml.includes("/episodio/3</loc>"));
  assert.doesNotMatch(xml, /lastmod|episodio.2|assistir|fonte-privada/);
  assert.ok((await (await get("temporadas-1.xml")).text()).includes("/temporada/1</loc>"));
  assert.equal((await get("episodios-2.xml")).status, 404);
});
