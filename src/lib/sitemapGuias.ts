import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { limiteCatalogo, SHARD_SIZE } from "./sitemap";
import { caminhoTemporada } from "./temporadasEditoriais";
import { GRUPOS_EXIBICAO } from "./episodeCoordinateRules";
import { episodiosVisiveis } from "./fichaTemporada";

type Guia = "temporadas" | "episodios";
type Linha = { id: string; titulo: string; temporada: number; numeroEp?: number };
const especiais = Object.keys(GRUPOS_EXIBICAO);

// Projeção no banco: só identificadores e títulos saem da consulta.
// Os poucos títulos com agrupamento próprio têm um arquivo separado.
const disponiveis = Prisma.sql`
  FROM "Episodio" e JOIN "Serie" s ON s.id = e."serieId"
  WHERE e.temporada > 0 AND e."numeroEp" > 0
    AND btrim(s.id) <> '' AND btrim(s.titulo) <> ''
    AND (btrim(e."urlDub") <> '' OR btrim(e."urlLeg") <> '')
    ${especiais.length ? Prisma.sql`AND (s."tmdbId" IS NULL OR s."tmdbId" NOT IN (${Prisma.join(especiais)}))` : Prisma.empty}
`;

export async function arquivosDosGuias() {
  // A contagem pode parar no teto. Evita carregar os episódios no índice.
  const teto = limiteCatalogo();
  // Se cada tipo cabe em um arquivo, a existência de um episódio basta
  // para garantir tanto a temporada quanto o episódio, sem duas contagens.
  if (teto <= SHARD_SIZE) {
    const amostra = await prisma.$queryRaw<unknown[]>(Prisma.sql`SELECT 1 ${disponiveis} LIMIT 1`);
    const n = amostra.length && teto > 0 ? 1 : 0;
    return { temporadas: n, episodios: n };
  }
  const [totais] = await prisma.$queryRaw<{ temporadas: number; episodios: number }[]>(Prisma.sql`
    SELECT
      (SELECT CAST(count(*) AS integer) FROM (
        SELECT 1 ${disponiveis} GROUP BY e."serieId", e.temporada LIMIT ${teto}
      ) t) AS temporadas,
      (SELECT CAST(count(*) AS integer) FROM (SELECT 1 ${disponiveis} LIMIT ${teto}) ep) AS episodios
  `);
  return {
    temporadas: Math.ceil(totais.temporadas / SHARD_SIZE),
    episodios: Math.ceil(totais.episodios / SHARD_SIZE),
  };
}

export async function caminhosDoGuia(tipo: Guia, shard: number) {
  const skip = (shard - 1) * SHARD_SIZE;
  const limite = limiteCatalogo();
  const take = Math.min(SHARD_SIZE, limite - skip);
  if (take <= 0) return [];
  // Sem teto, inclusões posteriores ficam no fim. Uma estreia não desloca
  // milhares de URLs entre arquivos que podem expirar em horários diferentes.
  const completo = limite === Number.MAX_SAFE_INTEGER;
  const ordemEp = completo ? Prisma.sql`e."createdAt" ASC` : Prisma.sql`e."createdAt" DESC`;
  const ordemTemp = completo ? Prisma.sql`min(e."createdAt") ASC` : Prisma.sql`max(e."createdAt") DESC`;
  const linhas = await prisma.$queryRaw<Linha[]>(tipo === "episodios" ? Prisma.sql`
    SELECT s.id, s.titulo, e.temporada, e."numeroEp" ${disponiveis}
    ORDER BY ${ordemEp}, e."serieId", e.temporada, e."numeroEp"
    LIMIT ${take} OFFSET ${skip}
  ` : Prisma.sql`
    SELECT s.id, s.titulo, e.temporada ${disponiveis}
    GROUP BY s.id, e.temporada
    ORDER BY ${ordemTemp}, s.id, e.temporada
    LIMIT ${take} OFFSET ${skip}
  `);
  return linhas.map(l => caminhoTemporada(l.id, l.titulo, l.temporada, l.numeroEp));
}

export async function caminhosAgrupados() {
  if (!especiais.length) return [];
  const series = await prisma.serie.findMany({
    where: { tmdbId: { in: especiais } },
    select: {
      id: true, titulo: true, tmdbId: true,
      episodios: {
        orderBy: [{ temporada: "asc" }, { numeroEp: "asc" }],
        select: { id: true, temporada: true, numeroEp: true, titulo: true, createdAt: true, urlDub: true, urlLeg: true },
      },
    },
  });
  const urls = new Set<string>();
  for (const serie of series) {
    if (!serie.id.trim() || !serie.titulo.trim()) continue;
    for (const ep of episodiosVisiveis(serie.tmdbId, serie.episodios)) {
      urls.add(caminhoTemporada(serie.id, serie.titulo, ep.temporada));
      urls.add(caminhoTemporada(serie.id, serie.titulo, ep.temporada, ep.numero));
    }
  }
  return Array.from(urls);
}
