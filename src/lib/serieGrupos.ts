import { episodioAbsoluto, estruturaDoCatalogo } from "./episodeCoordinates";
import { GRUPOS_EXIBICAO } from "./episodeCoordinateRules";

/**
 * Projeção da lista exibida de uma série em grupos (temporadas do provedor),
 * sem tocar no catálogo.
 *
 * Caso real: Hunter x Hunter (2011) tem no catálogo 6 arcos (26/12/20/17/61/12)
 * e cada arco depois do primeiro aparece em duas linhas — a absoluta (T2E27) e a
 * relativa (T2E1), o mesmo episódio. A ficha mostrava as duas. Aqui cada episódio
 * absoluto vira UMA entrada, em grupos 62/74/12.
 *
 * A entrada exibida é uma linha real do catálogo (a absoluta, quando existe):
 * `id`, `temporada` e `numeroEp` ficam como estão, porque histórico, próximo
 * episódio, link do player e outros provedores dependem deles. As outras linhas
 * do mesmo episódio ficam em `idsAlias`, para o progresso salvo por qualquer uma
 * delas continuar valendo. Estrutura do catálogo duvidosa → null (lista intacta).
 */
export interface LinhaEpisodio {
  id: string;
  temporada: number;
  numeroEp: number;
}

export type EpisodioAgrupado<T extends LinhaEpisodio> = T & {
  /** Grupo exibido (1..N). Só rótulo e agrupamento. */
  grupo: number;
  /** Posição dentro do grupo (1..tamanho), para metadados TMDB por temporada. */
  numeroNoGrupo: number;
  /** Ids das outras linhas do catálogo que são o mesmo episódio. */
  idsAlias: string[];
  /** Coordenadas (temporada/numeroEp) dessas mesmas linhas, para achar o grupo de um "continuar". */
  coordsAlias: Array<{ temporada: number; numeroEp: number }>;
};

export interface ProjecaoGrupos<T extends LinhaEpisodio> {
  episodios: EpisodioAgrupado<T>[];
  /** Números dos grupos exibidos: [1, 2, 3]. */
  grupos: number[];
}

/** Resolve a identidade canônica/alias sem transformar o grupo em coordenada de reprodução. */
export function episodioNoGrupo<T extends LinhaEpisodio>(projecao: ProjecaoGrupos<T> | null, id: string) {
  return projecao?.episodios.find(ep => ep.id === id || ep.idsAlias.includes(id));
}

export function projetarGrupos<T extends LinhaEpisodio>(
  tmdbId: string | null | undefined,
  episodios: ReadonlyArray<T>,
): ProjecaoGrupos<T> | null {
  const tamanhos = tmdbId ? GRUPOS_EXIBICAO[String(tmdbId)] : undefined;
  if (!tamanhos || episodios.length === 0) return null;

  const total = tamanhos.reduce((soma, n) => soma + n, 0);
  const ateTemporada = Math.max(...episodios.map((e) => e.temporada));
  const estrutura = estruturaDoCatalogo(episodios, ateTemporada);
  if (!estrutura) return null;

  const porAbsoluto = new Map<number, T[]>();
  for (const ep of episodios) {
    const abs = episodioAbsoluto(estrutura, ep.temporada, ep.numeroEp);
    if (abs === null || abs < 1 || abs > total) return null; // linha fora da estrutura: não adivinha
    const linhas = porAbsoluto.get(abs);
    if (linhas) linhas.push(ep); else porAbsoluto.set(abs, [ep]);
  }
  if (porAbsoluto.size !== total) return null; // lacuna: o agrupamento sairia errado

  const saida: EpisodioAgrupado<T>[] = [];
  let inicio = 0;
  tamanhos.forEach((n, i) => {
    for (let abs = inicio + 1; abs <= inicio + n; abs++) {
      const linhas = porAbsoluto.get(abs)!;
      const exibida = linhas.find((l) => l.numeroEp === abs) ?? linhas[0];
      saida.push({
        ...exibida,
        grupo: i + 1,
        numeroNoGrupo: abs - inicio,
        idsAlias: linhas.filter((l) => l !== exibida).map((l) => l.id),
        coordsAlias: linhas.filter((l) => l !== exibida).map((l) => ({ temporada: l.temporada, numeroEp: l.numeroEp })),
      });
    }
    inicio += n;
  });
  return { episodios: saida, grupos: tamanhos.map((_, i) => i + 1) };
}
