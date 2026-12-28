import { mock, test } from "node:test";
import assert from "node:assert/strict";

const chamadas: any[] = [];
const modelo = {
  findMany: async (args: any) => { chamadas.push(args); return [{ id: "1", titulo: "Dexter" }]; },
  count: async (args: any) => { chamadas.push(args); return 5000; },
};
mock.module("@/lib/prisma", { namedExports: { prisma: { filme: modelo, serie: modelo } } });

test("sitemap: sem popularidade vai para o fim; contagem e shard filtram igual", async () => {
  const { contarCatalogo, linhasDoShard } = await import("../sitemap");

  assert.equal(await contarCatalogo("series"), 1000);
  await linhasDoShard("series", 1);
  await linhasDoShard("filmes", 1);

  const [contagem, series, filmes] = chamadas;
  assert.deepEqual(series.orderBy, [
    { popularidade: { sort: "desc", nulls: "last" } },
    { nota: { sort: "desc", nulls: "last" } },
    { id: "asc" },
  ]);
  assert.deepEqual(contagem.where, series.where);
  assert.equal(series.take, 1000);
  for (const where of [series.where, filmes.where]) {
    assert.match(JSON.stringify(where), /urlDub/);
    assert.match(JSON.stringify(where), /"id":\{"not":""\},"titulo":\{"not":""\}/);
  }
});

test("sem teto, novos títulos entram no fim e a divisão não segue mudanças de popularidade", async () => {
  const anterior = process.env.SITEMAP_MAX_POR_TIPO;
  try {
    process.env.SITEMAP_MAX_POR_TIPO = "0";
    const { linhasDoShard } = await import("../sitemap");
    for (const tipo of ["series", "filmes"] as const) {
      await linhasDoShard(tipo, 2);
      const consulta = chamadas.at(-1);
      assert.deepEqual(consulta.orderBy, [{ createdAt: "asc" }, { id: "asc" }]);
      assert.equal(consulta.skip, 5000);
      assert.equal(consulta.take, 5000);
    }
  } finally {
    if (anterior === undefined) delete process.env.SITEMAP_MAX_POR_TIPO;
    else process.env.SITEMAP_MAX_POR_TIPO = anterior;
  }
});
