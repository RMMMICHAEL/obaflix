"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { Check, ChevronDown, Play, Star } from "lucide-react";
import { imgUrl } from "@/lib/tmdb";
import { useEstadoPessoal } from "@/components/ui/EstadoPessoal";
import { AndroidEpisodeActions } from "@/components/android/AndroidEpisodeActions";
import { useAquisicaoApp } from "@/components/catalog/AcquisitionProvider";

interface Ep {
  id: string;
  serieId: string;
  numeroEp: number;
  temporada: number;
  titulo: string | null;
  thumbnail: string | null;
  /** Disponibilidade de audio, nunca a URL da fonte. */
  dub: boolean;
  leg: boolean;
  createdAt: Date;
  /**
   * Só nos títulos com agrupamento próprio (lib/serieGrupos): grupo e posição
   * exibidos, e as outras linhas do catálogo que são o mesmo episódio. O link,
   * o id e a coordenada continuam os da linha — só rótulo e agrupamento mudam.
   */
  grupo?: number;
  numeroNoGrupo?: number;
  idsAlias?: string[];
  coordsAlias?: Array<{ temporada: number; numeroEp: number }>;
}

interface EpProgress {
  progressoSeg: number;
  duracaoSeg: number | null;
  concluido: boolean;
}

interface EpMetadata {
  overview: string | null;
  runtime: number | null;
  thumbnail: string | null;
}

export function EpisodeGrid({
  serieId,
  serieTitulo,
  episodios,
  temporadas,
  ratingMap = {},
  metadataMap = {},
  initialSeason,
}: {
  serieId: string;
  /** Só para rotular o modal de download ("Série - 1x3"). */
  serieTitulo: string;
  episodios: Ep[];
  temporadas: number[];
  ratingMap?: Record<string, number>;
  metadataMap?: Record<string, EpMetadata>;
  initialSeason?: number;
}) {
  // O grid vem do HTML cacheado ja na primeira temporada; progresso e temporada
  // de retomada chegam depois, sem segurar a pintura.
  const { continuar, progressoEpisodios } = useEstadoPessoal();
  const progresso: Record<string, EpProgress> = progressoEpisodios;
  // Navegador comum com streaming fechado: o episódio abre o modal de download
  // em vez de ir ao player. Electron, Android e site reaberto seguem pelo <Link>.
  const { deveInterceptar, abrir } = useAquisicaoApp();

  const [temp, setTemp] = useState(initialSeason ?? temporadas[0] ?? 1);
  const usuarioEscolheu = useRef(false);

  // A ficha entrega os metadados só da PRIMEIRA temporada no HTML; as demais
  // chegam sob demanda ao trocar de temporada, mescladas aqui. Sem isto a ficha
  // precisaria buscar os detalhes de TODAS as temporadas antes de aparecer.
  const [ratings, setRatings] = useState<Record<string, number>>(ratingMap);
  const [metas, setMetas] = useState<Record<string, EpMetadata>>(metadataMap);
  const temporadasCarregadas = useRef<Set<number>>(
    new Set([initialSeason ?? temporadas[0] ?? 1]),
  );

  useEffect(() => {
    // Pula para a temporada de onde o usuario parou — mas nunca por cima de uma
    // escolha manual, senao o select se mexeria embaixo do dedo dele.
    if (usuarioEscolheu.current) return;
    // Com agrupamento, a temporada do "continuar" é a do catálogo; o select usa o grupo.
    const visto = episodios.find((e) =>
      (e.temporada === continuar?.temporada && e.numeroEp === continuar?.numeroEp)
      || e.coordsAlias?.some((c) => c.temporada === continuar?.temporada && c.numeroEp === continuar?.numeroEp));
    const alvo = visto?.grupo ?? continuar?.temporada;
    if (alvo != null && temporadas.includes(alvo)) setTemp(alvo);
  }, [continuar, temporadas, episodios]);

  useEffect(() => {
    // Metadata pública da temporada selecionada, só quando ainda não carregada.
    // O endpoint devolve overview/runtime/thumbnail/nota — nunca URL/fonte.
    if (temporadasCarregadas.current.has(temp)) return;
    temporadasCarregadas.current.add(temp);
    const ac = new AbortController();
    fetch(`/api/series/${serieId}/temporada/${temp}`, { signal: ac.signal })
      .then((r) => {
        // 503 (falha transitória do TMDB) e afins entram no caminho de erro,
        // senão a temporada ficaria marcada como carregada para sempre.
        if (!r.ok) throw new Error("metadata");
        return r.json();
      })
      .then((data) => {
        if (!data) return;
        if (data.ratingMap) setRatings((prev) => ({ ...prev, ...data.ratingMap }));
        if (data.metadataMap) setMetas((prev) => ({ ...prev, ...data.metadataMap }));
      })
      .catch(() => {
        // Falha, resposta não-OK ou abort: libera a temporada para nova
        // tentativa numa próxima seleção. Sem log de URL/corpo/erro técnico.
        temporadasCarregadas.current.delete(temp);
      });
    return () => ac.abort();
  }, [temp, serieId]);

  const eps = episodios.filter((e) => (e.grupo ?? e.temporada) === temp);

  // Quantos episodios cada temporada tem, para rotular as opcoes do select.
  const contagem = new Map<number, number>();
  for (const ep of episodios) {
    const g = ep.grupo ?? ep.temporada;
    contagem.set(g, (contagem.get(g) ?? 0) + 1);
  }

  // Progresso salvo em qualquer linha do mesmo episodio vale para a linha exibida.
  const progressoDe = (ep: Ep): EpProgress | undefined => {
    const todos = [ep.id, ...(ep.idsAlias ?? [])].map((id) => progresso[id]).filter(Boolean);
    return todos.find((x) => x.concluido) ?? todos.sort((a, b) => b.progressoSeg - a.progressoSeg)[0];
  };

  const rotulo = (season: number) => {
    const total = contagem.get(season) ?? 0;
    return `Temporada ${season} — ${total} ${total === 1 ? "episódio" : "episódios"}`;
  };

  const isNovo = (d: Date) => Date.now() - new Date(d).getTime() < 7 * 24 * 3600 * 1000;

  if (!temporadas.length) return null;

  return (
    <section aria-labelledby="episodes-heading">
      <h2 id="episodes-heading" className="sr-only">
        Episódios
      </h2>

      {/*
        Um select no lugar da fileira de pilulas: com muitas temporadas a fileira
        tomava a largura toda e ainda exigia rolagem horizontal. O visual segue o
        mesmo das pilulas (chip escuro, ring branco, mesma tipografia).
      */}
      <div className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-2">
        <label
          htmlFor="seletor-temporada"
          className="text-[11px] font-bold uppercase tracking-[0.14em] text-zinc-500"
        >
          Selecione a temporada:
        </label>

        <div className="relative">
          <select
            id="seletor-temporada"
            value={temp}
            onChange={(event) => {
              usuarioEscolheu.current = true;
              setTemp(Number(event.target.value));
            }}
            className="min-h-11 appearance-none rounded-full bg-zinc-800 py-2.5 pl-5 pr-11 text-sm font-semibold text-white outline-none ring-1 ring-white/15 transition-colors duration-200 hover:bg-zinc-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/70"
          >
            {temporadas.map((season) => (
              <option key={season} value={season} className="bg-zinc-900 text-white">
                {rotulo(season)}
              </option>
            ))}
          </select>
          <ChevronDown
            size={16}
            aria-hidden="true"
            className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-zinc-400"
          />
        </div>
      </div>

      {/*
        Episodios empilhados numa coluna so. O banner 16:9 fica a esquerda com
        largura fixa em vez de ocupar a linha inteira: num item de lista, uma
        imagem de largura total empurraria titulo e sinopse para fora da tela a
        cada episodio e a leitura vertical se perderia.
      */}
      <ol className="flex flex-col divide-y divide-white/[0.06]">
        {eps.map((ep) => {
          const p = progressoDe(ep);
          const isWatched = p?.concluido === true;
          const isWatching = !isWatched && !!p && p.progressoSeg > 30;
          const watchPct =
            isWatching && p.duracaoSeg ? Math.min(100, (p.progressoSeg / p.duracaoSeg) * 100) : 0;
          // Metadado TMDB e por temporada/posicao do grupo (62/74/12), nao do arco.
          const chaveMeta = `${ep.grupo ?? ep.temporada}_${ep.numeroNoGrupo ?? ep.numeroEp}`;
          const metadata = metas[chaveMeta];
          const epRating = ratings[chaveMeta];
          const thumbnail = ep.thumbnail ?? metadata?.thumbnail;

          return (
            <li key={ep.id}>
              <Link
                href={`/assistir/serie/${serieId}/t${ep.temporada}/ep${ep.numeroEp}`}
                onClick={(e) => {
                  if (!deveInterceptar) return;
                  e.preventDefault();
                  abrir({
                    titulo: serieTitulo,
                    contexto: `Temporada ${ep.temporada}, Episódio ${ep.numeroEp}`,
                    poster: thumbnail ? imgUrl(thumbnail, "w500") : null,
                  });
                }}
                className="group/card flex items-start gap-3 rounded-xl py-3 transition-colors duration-200 hover:bg-white/[0.04] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/70 sm:gap-4 sm:px-2"
              >
                <div className="relative aspect-video w-[9.5rem] shrink-0 overflow-hidden rounded-xl bg-zinc-900 ring-1 ring-white/[0.07] transition-all duration-200 group-hover/card:ring-white/25 sm:w-[13rem] md:w-[15rem]">
                  {thumbnail ? (
                    <Image
                      src={imgUrl(thumbnail, "w500")}
                      alt={ep.titulo ?? `Episódio ${ep.numeroEp}`}
                      fill
                      sizes="(max-width: 640px) 152px, (max-width: 768px) 208px, 240px"
                      className="object-cover transition-transform duration-300 group-hover/card:scale-[1.04]"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center">
                      <Play size={22} className="text-zinc-700" />
                    </div>
                  )}

                  {/* Play no hover */}
                  <div className="absolute inset-0 flex items-center justify-center bg-zinc-950/45 opacity-0 transition-opacity duration-200 group-hover/card:opacity-100 group-focus-visible/card:opacity-100">
                    <span className="grid h-11 w-11 place-items-center rounded-full bg-white/95 shadow-lg">
                      <Play size={18} className="translate-x-[1px] text-black" fill="black" strokeWidth={0} />
                    </span>
                  </div>

                  {isWatched && (
                    <span className="absolute left-2 top-2 grid h-6 w-6 place-items-center rounded-full bg-emerald-600 shadow">
                      <Check size={13} className="text-white" strokeWidth={3} />
                    </span>
                  )}

                  <div className="absolute bottom-2 left-2 flex flex-wrap items-center gap-1.5">
                    {isNovo(ep.createdAt) && !isWatched && (
                      <Badge className="bg-red-600 text-white">NOVO</Badge>
                    )}
                    {ep.dub && <Badge className="bg-zinc-950/80 text-zinc-100">DUB</Badge>}
                    {ep.leg && <Badge className="bg-zinc-950/80 text-zinc-100">LEG</Badge>}
                  </div>

                  {metadata?.runtime && (
                    <span className="absolute bottom-2 right-2 rounded bg-zinc-950/80 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-zinc-100 backdrop-blur-sm">
                      {metadata.runtime}min
                    </span>
                  )}

                  {isWatching && (
                    <div className="absolute bottom-0 left-0 right-0 h-1 bg-zinc-950/60">
                      <div className="h-full bg-red-600" style={{ width: `${watchPct}%` }} />
                    </div>
                  )}
                </div>

                <div className="min-w-0 flex-1 py-0.5">
                  <div className="flex items-start justify-between gap-2">
                    <p className="line-clamp-2 text-sm font-semibold leading-snug text-zinc-100 transition-colors group-hover/card:text-white sm:text-base">
                      {ep.numeroNoGrupo ?? ep.numeroEp}. {ep.titulo ?? `Episódio ${ep.numeroNoGrupo ?? ep.numeroEp}`}
                    </p>
                    {epRating && (
                      <span className="flex shrink-0 items-center gap-0.5 pt-0.5 text-[11px] font-semibold text-amber-400">
                        <Star size={10} fill="currentColor" strokeWidth={0} /> {epRating.toFixed(1)}
                      </span>
                    )}
                  </div>
                  {metadata?.overview && (
                    <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-zinc-500 sm:line-clamp-3 sm:text-sm">
                      {metadata.overview}
                    </p>
                  )}
                </div>
              </Link>

              {/*
                Fora do <Link>: um <button> dentro de <a> e HTML invalido, e no
                Android baixar nunca pode navegar para a pagina de reproducao —
                navegar seria intencao de assistir, que e exatamente o que
                baixar nao significa. No navegador, no Electron e na TV este
                componente devolve null e nada muda.
              */}
              <AndroidEpisodeActions
                serieId={serieId}
                serieTitulo={serieTitulo}
                temporada={ep.temporada}
                numeroEp={ep.numeroEp}
                tituloEpisodio={`${ep.numeroEp}. ${ep.titulo ?? `Episódio ${ep.numeroEp}`}`}
                poster={thumbnail ? imgUrl(thumbnail, "w500") : null}
              />
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function Badge({ children, className }: { children: React.ReactNode; className: string }) {
  return (
    <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold backdrop-blur-sm ${className}`}>
      {children}
    </span>
  );
}
