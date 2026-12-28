import { prisma } from "./prisma";
import { edicoes, mesmaSerie } from "./temporadasEditoriais";
import { GRUPOS_EXIBICAO } from "./episodeCoordinateRules";
import { projetarGrupos } from "./serieGrupos";

const campos = {
  id: true, temporada: true, numeroEp: true, titulo: true, createdAt: true,
  urlDub: true, urlLeg: true,
} as const;

type Linha = {
  id: string; temporada: number; numeroEp: number; titulo: string | null;
  createdAt: Date; urlDub: string | null; urlLeg: string | null;
};

// O guia usa a numeração visível da grade. O player recebe a coordenada original.
export function episodiosVisiveis(tmdbId: string | null, linhas: Linha[]) {
  const projecao = projetarGrupos(tmdbId, linhas);
  return (projecao?.episodios ?? linhas)
    .filter(e => e.temporada > 0 && e.numeroEp > 0 && (e.urlDub?.trim() || e.urlLeg?.trim()))
    .map(e => ({
      temporada: "grupo" in e ? Number(e.grupo) : e.temporada,
      numero: "numeroNoGrupo" in e ? Number(e.numeroNoGrupo) : e.numeroEp,
      temporadaOrigem: e.temporada, numeroOrigem: e.numeroEp,
      nome: e.titulo?.trim(), adicionado: e.createdAt,
      dub: Boolean(e.urlDub?.trim()), leg: Boolean(e.urlLeg?.trim()),
    }));
}

export async function carregarTemporada(id: string, temporada: number) {
  const serie = await prisma.serie.findUnique({
    where: { id },
    select: {
      id: true, titulo: true, tipo: true, tmdbId: true, poster: true, background: true,
      episodios: {
        where: { temporada, numeroEp: { gt: 0 } },
        orderBy: { numeroEp: "asc" }, select: campos,
      },
    },
  });
  if (!serie?.titulo.trim()) return null;
  // Apenas os títulos com agrupamento especial precisam das outras temporadas.
  const linhas = serie.tmdbId && GRUPOS_EXIBICAO[serie.tmdbId]
    ? await prisma.episodio.findMany({
        where: { serieId: id }, orderBy: [{ temporada: "asc" }, { numeroEp: "asc" }], select: campos,
      })
    : serie.episodios;
  const episodios = episodiosVisiveis(serie.tmdbId, linhas).filter(e => e.temporada === temporada);
  if (!episodios.length) return null;
  const edicao = edicoes.find(e => mesmaSerie(e, serie) && e.temporada === temporada);
  return {
    id, titulo: serie.titulo, tipo: serie.tipo, tmdbId: serie.tmdbId,
    imagem: serie.background || serie.poster, temporada, episodios, edicao,
  };
}
