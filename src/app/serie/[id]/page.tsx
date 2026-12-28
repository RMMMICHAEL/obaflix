import Link from "next/link";
import { caminhoTemporada } from "@/lib/temporadasEditoriais";
import { notFound } from "next/navigation";
import {
  imgUrl,
  getTVVideos,
  getTVSeasonDetails,
  getTVImages,
  getTVCertification,
  pickTrailer,
  pickLogo,
  pickHeroBackdrop,
} from "@/lib/tmdb";
import { extrairMetadataEpisodios } from "@/lib/tmdbEpisodios";
import { prisma } from "@/lib/prisma";
import { EpisodeGrid } from "./EpisodeGrid";
import { projetarGrupos } from "@/lib/serieGrupos";
import { SerieCreditosClient } from "./SerieCreditosClient";
import { SerieRecomendacoesClient } from "./SerieRecomendacoesClient";
import { EstadoPessoalProvider } from "@/components/ui/EstadoPessoal";
import { BannerDesktop } from "@/components/ads/BannerDesktop";
import { MediaHero } from "@/components/ui/MediaHero";
import { Breadcrumbs } from "@/components/seo/Breadcrumbs";
import { JsonLd } from "@/components/seo/JsonLd";
import { absoluteUrl, mediaMetadata, tituloFicha, descricaoFicha } from "@/lib/seo";
import { AcquisitionProvider } from "@/components/catalog/AcquisitionProvider";
import { ConviteAquisicao } from "@/components/catalog/ConviteAquisicao";
import { tagsFicha } from "@/lib/seoTags";
import { FichaSeoExtra } from "@/components/catalog/FichaSeoExtra";
import { WEB_STREAMING_ENABLED } from "@/config/site-mode";
import { catalogPath, catalogSlugId, parseSeoParam } from "@/lib/catalog-url";
import { permanentRedirect } from "next/navigation";

/**
 * Publica e igual para todo mundo; progresso e continuar assistindo chegam pelo
 * EstadoPessoal depois da hidratacao.
 *
 * ISR com TTL longo — ver a nota longa em /filme/[id], inclusive por que
 * `force-dynamic` + Cache-Control no next.config NAO serve na Vercel.
 *
 * 6h e nao 24h: serie no ar ganha episodio, e o `revalidatePath` do sync foi
 * removido junto com a tentativa anterior. Sao no maximo 4 escritas por dia por
 * serie efetivamente acessada.
 */
export const revalidate = 21600;

/** Vazio de proposito — ver a nota em /filme/[id]. */
export async function generateStaticParams() {
  return [];
}

export async function generateMetadata({ params }: { params: { id: string } }) {
  const id = parseSeoParam(params.id);
  const serie = await prisma.serie.findUnique({
    where: { id },
    select: { titulo: true, tituloOriginal: true, sinopse: true, background: true, poster: true, ano: true, tipo: true },
  });
  if (!serie?.titulo.trim()) return { title: "Série não encontrada", robots: { index: false, follow: false } };

  // Intenção "assistir <título> online"; o template do layout acrescenta
  // " | Obaflix". A description combina a chamada de intenção com a sinopse real
  // — mesma string vai para OG/Twitter via mediaMetadata. Canonical slug--id.
  const image = serie.background ?? serie.poster;
  return mediaMetadata({
    title: tituloFicha("serie", serie.titulo),
    description: descricaoFicha("serie", serie.titulo, serie.sinopse),
    keywords: tagsFicha(serie.tipo, serie.titulo, serie.tituloOriginal, serie.ano),
    path: catalogPath("serie", id, serie.titulo),
    image: image ? imgUrl(image, "original") : null,
    type: "video.tv_show",
  });
}

export default async function SeriePage({ params }: { params: { id: string } }) {
  const id = parseSeoParam(params.id);
  const serie = await prisma.serie.findUnique({
    where: { id },
    include: { generos: { include: { genero: true } } },
  });

  // Registro sem título (linha quebrada do provedor) não é uma ficha.
  if (!serie?.titulo.trim()) notFound();

  // Uma URL canônica por série: slug divergente ou ID puro legado → 308 para
  // `<slug>--<id>`. anime/desenho também vivem em `/serie/<...>`.
  if (params.id !== catalogSlugId(serie.titulo, serie.id)) {
    permanentRedirect(catalogPath("serie", serie.id, serie.titulo));
  }

  // ── Caminho crítico: só o necessário para a ficha ficar utilizável ──────────
  // Série + episódios (Prisma), trailer e classificação do hero, e imagens do
  // TMDB APENAS quando faltar arte local. Elenco/direção e a MELHORIA TMDB das
  // recomendações são buscados no cliente (endpoints públicos), fora do ISR.
  const precisaImagens = !serie.background || !serie.logo;
  const generoIds = serie.generos.map((g: any) => g.generoId);
  const [episodios, videos, certificacao, images, recomendacoesLocais] = await Promise.all([
    prisma.episodio.findMany({
      where: { serieId: serie.id },
      orderBy: [{ temporada: "asc" }, { numeroEp: "asc" }],
      // Select explicito: sem ele a linha inteira vinha do Postgres e ia
      // parar no client component, urlDub/urlLeg incluidos.
      select: {
        id: true, serieId: true, temporada: true, numeroEp: true,
        titulo: true, thumbnail: true, createdAt: true,
        urlDub: true, urlLeg: true,
      },
    }),
    serie.tmdbId ? getTVVideos(serie.tmdbId) : null,
    serie.tmdbId ? getTVCertification(serie.tmdbId) : null,
    // Só busca imagens se faltar backdrop OU logo local — senão a arte do banco
    // basta e a chamada ao TMDB é evitada.
    precisaImagens && serie.tmdbId ? getTVImages(serie.tmdbId) : null,
    // Baseline de "conteúdos parecidos" por gênero, LOCAL (sem TMDB), em paralelo:
    // garante os <a>/<Link> de internal linking no HTML inicial (ISR). O cliente
    // só MELHORA essa seleção com o TMDB depois da hidratação. Sem COUNT.
    prisma.serie.findMany({
      where: { id: { not: serie.id }, generos: { some: { generoId: { in: generoIds } } } },
      take: 20,
      select: { id: true, titulo: true, poster: true, background: true, logo: true, ano: true, nota: true, tipo: true },
    }),
  ]);
  const recomendacoesIniciais = recomendacoesLocais.map((s) => ({ ...s, tipo: s.tipo as any }));

  // EpisodeGrid e client component: o que atravessa vira payload publico, entao
  // a URL da fonte fica aqui e so a disponibilidade segue adiante.
  const episodiosPublicos = episodios.map(({ urlDub, urlLeg, ...ep }) => ({
    ...ep,
    dub: Boolean(urlDub?.trim()),
    leg: Boolean(urlLeg?.trim()),
  }));

  // Disponibilidade de áudio da série: só os booleanos derivados — a URL nunca
  // sai do servidor. Alimenta a frase visível do bloco SEO.
  const temDub = episodiosPublicos.some((e) => e.dub);
  const temLeg = episodiosPublicos.some((e) => e.leg);

  // Títulos com agrupamento próprio (ex.: HxH 62/74/12): a lista exibida é uma
  // projeção que só muda grupo e rótulo — id, temporada e numeroEp de cada linha
  // seguem os do catálogo. Sem regra ou com estrutura duvidosa, vem a lista de sempre.
  const projecao = projetarGrupos(serie.tmdbId, episodiosPublicos);
  const listaEpisodios = projecao?.episodios ?? episodiosPublicos;
  const guias = new Set(listaEpisodios.filter(e => (e.dub || e.leg) && e.numeroEp > 0)
    .map(e => "grupo" in e ? Number(e.grupo) : e.temporada));
  const temporadas = projecao?.grupos
    ?? Array.from(new Set(episodios.map((e) => e.temporada))).sort((a, b) => a - b);

  // Só a PRIMEIRA temporada entra no caminho crítico (uma chamada, não mais o
  // Promise.all sobre TODAS as temporadas). As outras temporadas buscam seus
  // metadados sob demanda pelo EpisodeGrid, quando selecionadas.
  const initialSeason = temporadas[0];
  const initialSeasonDetails =
    serie.tmdbId && initialSeason != null
      ? await getTVSeasonDetails(serie.tmdbId, initialSeason)
      : null;
  const { ratingMap: epRatingMap, metadataMap: epMetadataMap } = extrairMetadataEpisodios([
    initialSeasonDetails,
  ]);

  const trailer = pickTrailer(videos?.results);

  // Logo transparente e backdrop sem texto queimado para o hero.
  const heroLogo = serie.logo ?? pickLogo(images);
  const heroBackdrop = serie.background ?? pickHeroBackdrop(images);

  // Botao principal na versao neutra: primeiro episodio. Se o usuario tiver onde
  // retomar, o MediaHero troca href e rotulo quando o estado pessoal chega.
  const primeiroEp = episodios[0];
  const watchHref = primeiroEp
    ? `/assistir/serie/${serie.id}/t${primeiroEp.temporada}/ep${primeiroEp.numeroEp}`
    : null;
  const watchLabel = primeiroEp ? `Assistir T${primeiroEp.temporada} E${primeiroEp.numeroEp}` : "Assistir";

  const canonicalUrl = absoluteUrl(catalogPath("serie", serie.id, serie.titulo));
  const generosLinks = serie.generos.map((g: any) => ({ id: g.generoId, nome: g.genero.nome }));
  const genres = serie.generos.map((item: any) => item.genero.nome);

  // Frase derivada SÓ de dados reais: contagem de temporadas e episódios.
  const nTemporadas = temporadas.length || serie.temporadas || 0;
  const nEpisodios = listaEpisodios.length;
  const descricaoTemporadas =
    nEpisodios > 0
      ? `${serie.titulo} possui ${nTemporadas} ${nTemporadas === 1 ? "temporada" : "temporadas"} e ${nEpisodios} ${nEpisodios === 1 ? "episódio" : "episódios"} disponíveis no catálogo.`
      : null;
  // JSON-LD da série no HTML inicial (ISR), com TODOS os campos que não dependem
  // de créditos. Só `actor` ficou de fora: depende do elenco (TMDB secundário,
  // agora client-side) e é opcional — a página não espera os créditos por ele.
  // Ver nota de SEO no relatório da Fase 1A.2.
  const numberOfSeasons = projecao ? temporadas.length : serie.temporadas || temporadas.length;
  const seriesSchema = {
    "@context": "https://schema.org",
    "@type": "TVSeries",
    name: serie.titulo,
    alternateName: serie.tituloOriginal || undefined,
    description: serie.sinopse || undefined,
    image: serie.poster ? imgUrl(serie.poster, "w500") : undefined,
    dateCreated: serie.ano ? String(serie.ano) : undefined,
    numberOfSeasons: numberOfSeasons || undefined,
    numberOfEpisodes: nEpisodios || undefined,
    genre: genres,
    contentRating: certificacao || undefined,
    aggregateRating:
      serie.nota && serie.voteCount && serie.voteCount > 0
        ? {
            "@type": "AggregateRating",
            ratingValue: serie.nota,
            bestRating: 10,
            worstRating: 0,
            ratingCount: serie.voteCount,
          }
        : undefined,
    url: canonicalUrl,
    identifier: serie.imdbId || serie.tmdbId || serie.id,
    inLanguage: "pt-BR",
  };

  // Série "pura" ganha o degrau Séries (/series já é página pública, Fase 2).
  // Anime e desenho seguem Início › Título por enquanto: /animes e /desenhos
  // ainda não têm versão pública para navegador comum. Visual e JSON-LD
  // concordam.
  const ehSeriePura = serie.tipo === "serie";
  const breadcrumbSchema = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Início", item: absoluteUrl("/") },
      ...(ehSeriePura
        ? [{ "@type": "ListItem", position: 2, name: "Séries", item: absoluteUrl("/series") }]
        : []),
      { "@type": "ListItem", position: ehSeriePura ? 3 : 2, name: serie.titulo, item: canonicalUrl },
    ],
  };

  return (
    <EstadoPessoalProvider conteudoId={serie.id} tipo="serie">
    <AcquisitionProvider streamingAberto={WEB_STREAMING_ENABLED}>
    <div className="min-h-screen">
      <JsonLd data={[seriesSchema, breadcrumbSchema]} />

      <ConviteAquisicao posicao="serie" variante="android-topo" titulo={serie.titulo} />
      <MediaHero
        conteudoId={serie.id}
        tipo={serie.tipo as any}
        titulo={serie.titulo}
        heading={`Assistir ${serie.titulo} online`}
        tituloOriginal={serie.tituloOriginal}
        backdrop={heroBackdrop}
        logo={heroLogo}
        sinopse={serie.sinopse}
        ano={serie.ano}
        certificacao={certificacao}
        nota={serie.nota}
        imdbId={serie.imdbId}
        temporadas={temporadas.length || serie.temporadas}
        top250={serie.top250}
        generos={serie.generos.map((g: any) => ({ id: g.generoId, nome: g.genero.nome }))}
        watchHref={watchHref}
        watchLabel={watchLabel}
        // Mesma coleção que alimenta o EpisodeGrid abaixo: o hero e a lista não
        // podem discordar sobre quantos episódios existem. Só as ações de
        // Baixar/Transmitir do Android usam isto — quando há mais de um
        // episódio elas levam à lista em vez de escolher por conta própria.
        totalEpisodios={listaEpisodios.length}
        episodioUnico={
          episodiosPublicos.length === 1
            ? {
                temporada: episodiosPublicos[0].temporada,
                numeroEp: episodiosPublicos[0].numeroEp,
              }
            : null
        }
        trailerKey={trailer?.key}
        dub={temDub}
        leg={temLeg}
        shareUrl={canonicalUrl}
      />

      {/* Abaixo do hero, no fluxo: não cobre Assistir/Trailer nem as informações.
          Só no app Windows; em qualquer outro ambiente não renderiza nada. */}
      <ConviteAquisicao posicao="serie" variante="desktop" />
      <BannerDesktop posicao="detalhe" />

      {/* Temporadas e episódios logo abaixo do hero */}
      {temporadas.length > 0 && (
        // O id é o destino de "Baixar"/"Transmitir" do hero quando ainda não há
        // um episódio escolhido: em vez de decidir por conta própria, a ação
        // leva até aqui. `scroll-mt` desconta o cabeçalho fixo, senão o topo da
        // lista para debaixo dele e a pessoa não vê o que foi destacado.
        <div id="episodios" className="scroll-mt-24 px-4 pt-2 md:px-14 md:pt-4">
          <h2 className="text-lg font-bold text-white md:text-xl">
            Temporadas e episódios de {serie.titulo}
          </h2>
          {descricaoTemporadas ? (
            <p className="mb-4 mt-2 max-w-2xl text-sm leading-relaxed text-zinc-400 md:text-[15px]">
              {descricaoTemporadas}
            </p>
          ) : (
            <div className="mb-2" />
          )}
          {temporadas.filter(t => t > 0 && guias.has(t)).map(t => (
            <Link key={t} prefetch={false} href={caminhoTemporada(serie.id, serie.titulo, t)}
              className="mb-4 mr-3 inline-block rounded-lg border border-white/15 px-4 py-2 text-sm font-semibold hover:bg-white/10">
              {t}ª temporada · Guia de episódios
            </Link>
          ))}
          <EpisodeGrid
            serieId={serie.id}
            serieTitulo={serie.titulo}
            episodios={listaEpisodios}
            temporadas={temporadas}
            ratingMap={epRatingMap}
            metadataMap={epMetadataMap}
            initialSeason={temporadas[0]}
          />
        </div>
      )}

      <div className="px-4 pb-4 pt-8 md:px-14">
        <Breadcrumbs
          items={[
            { label: "Início", href: "/" },
            ...(ehSeriePura ? [{ label: "Séries", href: "/series" }] : []),
            { label: serie.titulo },
          ]}
        />

        {/* Elenco/direção: buscados no cliente (endpoint público), fora do ISR.
            O hero/episódios não esperam por eles. */}
        <SerieCreditosClient serieId={serie.id} />
      </div>

      {/* Conteúdos parecidos: baseline LOCAL por gênero já no HTML inicial (links
          internos de SEO), melhorada pelo TMDB no cliente após a hidratação. */}
      <SerieRecomendacoesClient
        serieId={serie.id}
        serieTitulo={serie.titulo}
        initialItems={recomendacoesIniciais}
      />

      <FichaSeoExtra titulo={serie.titulo} tipo="serie" generos={generosLinks} dub={temDub} leg={temLeg}
        dataCatalogo={episodios.reduce<Date | undefined>((ultima, e) =>
          !ultima || e.createdAt > ultima ? e.createdAt : ultima, undefined)}
        perguntas={[
          ["Em que ano a série estreou?", serie.ano ? String(serie.ano) : null],
          [`Quantas temporadas de ${serie.titulo} estão no catálogo?`, descricaoTemporadas],
        ]} />
    </div>
    </AcquisitionProvider>
    </EstadoPessoalProvider>
  );
}
