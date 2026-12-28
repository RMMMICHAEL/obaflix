import { cache } from "react";
import Link from "next/link";
import Image from "next/image";
import { notFound, permanentRedirect } from "next/navigation";
import { WEB_STREAMING_ENABLED } from "@/config/site-mode";
import { AcquisitionProvider } from "@/components/catalog/AcquisitionProvider";
import { AssistirEpisodio } from "@/components/catalog/AssistirEpisodio";
import { DuvidasFicha } from "@/components/catalog/DuvidasFicha";
import { Breadcrumbs } from "@/components/seo/Breadcrumbs";
import { JsonLd } from "@/components/seo/JsonLd";
import { catalogPath, catalogSlugId, parseSeoParam } from "@/lib/catalog-url";
import { carregarTemporada } from "@/lib/fichaTemporada";
import { caminhoTemporada, POR_PAGINA, resolverPartes, tituloTemporada } from "@/lib/temporadasEditoriais";
import { absoluteUrl, mediaMetadata } from "@/lib/seo";
import { getTVSeasonDetails, imgUrl } from "@/lib/tmdb";

export const revalidate = 21600;
export async function generateStaticParams() { return []; }

type Props = { params: { id: string; partes: string[] } };

function paginaGuia(base: string, n: number) {
  return n === 1 ? base : base + "/pagina/" + n;
}

// Metadados e HTML reutilizam a leitura durante a mesma renderização.
const resolver = cache(async (slug: string, partes: string) => {
  const ref = resolverPartes(JSON.parse(partes));
  const chave = parseSeoParam(slug);
  if (!ref || !chave.trim() || chave.includes("/")) notFound();
  const serie = await carregarTemporada(chave, ref.temporada);
  if (!serie) notFound();
  const { id, titulo, temporada, episodios, edicao } = serie;
  const indice = ref.numero === undefined ? 0 : episodios.findIndex(e => e.numero === ref.numero);
  const inicio = (ref.pagina - 1) * POR_PAGINA;
  if (indice < 0 || inicio >= episodios.length) notFound();
  const ep = ref.numero === undefined ? undefined : episodios[indice];
  const path = paginaGuia(caminhoTemporada(id, titulo, temporada, ref.numero), ref.pagina);
  if (slug !== catalogSlugId(titulo, id)) permanentRedirect(path);
  const title = tituloTemporada(titulo, temporada, ref.numero)
    + (ref.pagina > 1 ? " – Página " + ref.pagina : "");
  // A ficha local continua útil se o complemento externo demorar.
  const detalhes = serie.tmdbId ? await getTVSeasonDetails(serie.tmdbId, temporada, 1500) : null;
  const externos = Array.isArray(detalhes?.episodes) ? detalhes.episodes : [];
  const meta = new Map(externos.filter(e => e.season_number === temporada).map(e => [e.episode_number, e]));
  const info = ep ? meta.get(ep.numero) : undefined;
  const nome = info?.name?.trim() || ep?.nome;
  const visiveis = episodios.slice(inicio, inicio + POR_PAGINA);
  const textoProprio = ep ? edicao?.resumos[ep.numero] : ref.pagina === 1 ? edicao?.introducao : undefined;
  const resumo = textoProprio || info?.overview?.trim() || (ep
    ? [nome, `Episódio ${ep.numero} da ${temporada}ª temporada de ${titulo}`, audio(ep)].filter(Boolean).join(" · ")
    : `Confira ${episodios.length === 1 ? "o episódio disponível" : "os episódios disponíveis"} da ${temporada}ª temporada de ${titulo} e as opções de áudio e legenda.`
      + (episodios.length > POR_PAGINA ? ` Nesta página, episódios ${visiveis[0].numero} a ${visiveis[visiveis.length - 1].numero}.` : ""));
  return { serie, ep, path, title, nome, info, meta, resumo, indice, visiveis, pagina: ref.pagina,
    revisao: textoProprio ? edicao?.revisao : undefined };
});

type Episodio = { dub: boolean; leg: boolean };
function audio(e: Episodio) {
  return e.dub && e.leg ? "Dublado e legendado" : e.dub ? "Dublado" : "Legendado";
}

export async function generateMetadata({ params }: Props) {
  const { serie, path, title, resumo } = await resolver(params.id, JSON.stringify(params.partes));
  return mediaMetadata({
    title, path, description: resumo, type: "video.tv_show",
    image: serie.imagem ? imgUrl(serie.imagem, "w780") : null,
  });
}

export default async function PaginaTemporada({ params }: Props) {
  const { serie, ep, path, title, nome, info, meta, resumo, revisao, indice, visiveis, pagina } = await resolver(params.id, JSON.stringify(params.partes));
  const { id, titulo, temporada, episodios } = serie;
  const base = catalogPath("serie", id, titulo);
  const caminho = (n?: number) => caminhoTemporada(id, titulo, temporada, n);
  const trilha = [
    { label: "Início", href: "/" }, ...(serie.tipo === "serie" ? [{ label: "Séries", href: "/series" }] : []),
    { label: titulo, href: base }, { label: `Temporada ${temporada}`, href: caminho() },
    ...(ep ? [{ label: `Episódio ${ep.numero}`, href: path }] : []),
    ...(pagina > 1 ? [{ label: `Página ${pagina}`, href: path }] : []),
  ];
  const atual = ep ?? visiveis[0];
  const arte = info?.still_path || serie.imagem;
  const data = ep?.adicionado ?? episodios.reduce((maisRecente, e) =>
    e.adicionado > maisRecente ? e.adicionado : maisRecente, episodios[0].adicionado);
  const rotulo = (n: number) => `${temporada}x${String(n).padStart(2, "0")}`;
  const contagem = episodios.length === 1 ? "1 episódio" : `${episodios.length} episódios`;
  const schema = {
    "@context": "https://schema.org", "@type": ep ? "TVEpisode" : "TVSeason",
    name: ep ? nome || `Episódio ${ep.numero}` : `${titulo} – Temporada ${temporada}`,
    url: absoluteUrl(path), description: resumo, inLanguage: "pt-BR",
    image: arte ? imgUrl(arte, "w780") : undefined,
    partOfSeries: { "@type": "TVSeries", name: titulo, url: absoluteUrl(base) },
    ...(ep ? {
      episodeNumber: ep.numero, duration: info?.runtime ? `PT${info.runtime}M` : undefined,
      partOfSeason: { "@type": "TVSeason", seasonNumber: temporada, url: absoluteUrl(caminho()) },
    } : {
      seasonNumber: temporada, numberOfEpisodes: episodios.length,
      episode: visiveis.map(e => ({ "@type": "TVEpisode", episodeNumber: e.numero, url: absoluteUrl(caminho(e.numero)) })),
    }),
  };
  const link = "rounded-lg border border-white/20 px-4 py-3 text-sm font-medium text-zinc-100 hover:bg-white/10";
  return (
    <article className="mx-auto max-w-6xl px-4 pb-20 pt-24 md:px-14 md:pt-32">
      <JsonLd data={[schema, {
        "@context": "https://schema.org", "@type": "BreadcrumbList",
        itemListElement: trilha.map((item, i) => ({
          "@type": "ListItem", position: i + 1, name: item.label, item: absoluteUrl(item.href),
        })),
      }]} />
      <Breadcrumbs items={trilha.map((item, i) => i === trilha.length - 1 ? { label: item.label } : item)} />
      <div className="grid items-center gap-6 md:grid-cols-2 md:gap-10">
        {arte && <div className="relative aspect-video overflow-hidden rounded-2xl bg-zinc-900 md:order-last">
          <Image src={imgUrl(arte, "w780")} fill priority sizes="(min-width: 768px) 500px, 95vw" alt="" className="object-cover" />
        </div>}
        <div>
          <p className="mb-2 text-sm font-semibold text-red-400">
            {ep ? [rotulo(ep.numero), nome, info?.runtime ? `${info.runtime} min` : null, audio(ep)].filter(Boolean).join(" · ") : contagem}
          </p>
          <h1 className="text-3xl font-bold tracking-tight text-white md:text-4xl">{title}</h1>
          <p className="my-5 leading-relaxed text-zinc-300">{resumo}</p>
          <p className="mb-5 text-xs text-zinc-400">
            {revisao ? <>Resumo atualizado em <time dateTime={revisao}>{revisao.split("-").reverse().join("/")}</time></>
              : <>{ep ? "Adicionado ao catálogo" : "Última inclusão de episódio"} em{" "}
                <time dateTime={data.toISOString()}>{data.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}</time></>}
          </p>
          <AcquisitionProvider streamingAberto={WEB_STREAMING_ENABLED}>
            <AssistirEpisodio id={id} titulo={titulo} temporada={temporada} episodio={atual.numero}
              temporadaOrigem={atual.temporadaOrigem} numeroOrigem={atual.numeroOrigem} />
          </AcquisitionProvider>
        </div>
      </div>
      {ep ? (
        <nav aria-label="Navegar pelos episódios" className="mt-8 flex flex-wrap gap-3">
          {indice > 0 && <Link className={link} prefetch={false} href={caminho(episodios[indice - 1].numero)}>← Episódio anterior</Link>}
          <Link className={link} prefetch={false} href={paginaGuia(caminho(), 1 + Math.floor(indice / POR_PAGINA))}>Episódios da {temporada}ª temporada</Link>
          {indice + 1 < episodios.length && <Link className={link} prefetch={false} href={caminho(episodios[indice + 1].numero)}>Próximo episódio →</Link>}
        </nav>
      ) : (
        <section className="mt-10">
          <h2 className="mb-3 text-xl font-bold text-white">{titulo} – Temporada {temporada}</h2>
          <ol className="divide-y divide-white/10">
            {visiveis.map(e => (
              <li key={e.numero}>
                <Link prefetch={false} href={caminho(e.numero)} className="group block rounded-lg py-4 hover:bg-white/5">
                  <span className="text-xs font-medium text-zinc-400">{rotulo(e.numero)} · {audio(e)}</span>
                  <h3 className="my-1 font-semibold text-white group-hover:underline">
                    Episódio {e.numero}{(meta.get(e.numero)?.name || e.nome) && " – " + (meta.get(e.numero)?.name || e.nome)}
                  </h3>
                  {(serie.edicao?.resumos[e.numero] || meta.get(e.numero)?.overview?.trim()) && (
                    <p className="max-w-3xl text-sm leading-relaxed text-zinc-300 line-clamp-3">
                      {(serie.edicao?.resumos[e.numero] || meta.get(e.numero)?.overview?.trim())?.slice(0, 360)}
                    </p>
                  )}
                </Link>
              </li>
            ))}
          </ol>
          {episodios.length > POR_PAGINA && (
            <nav aria-label="Páginas da temporada" className="mt-6 flex flex-wrap items-center gap-3 text-white">
              {pagina > 1 && <Link className={link} prefetch={false} href={paginaGuia(caminho(), pagina - 1)}>Anterior</Link>}
              <span aria-current="page">Página {pagina} de {Math.ceil(episodios.length / POR_PAGINA)}</span>
              {pagina * POR_PAGINA < episodios.length && <Link className={link} prefetch={false} href={paginaGuia(caminho(), pagina + 1)}>Próxima</Link>}
            </nav>
          )}
        </section>
      )}
      <DuvidasFicha titulo={ep ? `${titulo} ${rotulo(ep.numero)}` : `a ${temporada}ª temporada de ${titulo}`}
        perguntas={[
          [ep ? `Onde assistir ao episódio ${ep.numero} da ${temporada}ª temporada de ${titulo}?` : `Onde assistir à ${temporada}ª temporada de ${titulo}?`,
            WEB_STREAMING_ENABLED ? "No Obaflix, pelo navegador ou pelo aplicativo." : "No aplicativo Obaflix para Android, Android TV ou Windows."],
          [`Quantos episódios da ${temporada}ª temporada estão no catálogo?`, `O Obaflix lista ${contagem} desta temporada.`],
          [`Quais são as opções do episódio ${atual.numero}?`, ep ? audio(ep) + "." : null],
          [`Quanto tempo dura o episódio ${atual.numero}?`, info?.runtime ? `${info.runtime} minutos.` : null],
        ]} />
    </article>
  );
}
