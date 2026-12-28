import { notFound } from "next/navigation";
import {
  imgUrl,
  getMovieVideos,
  getMovieCredits,
  getMovieRecommendations,
  getMovieImages,
  getMovieCertification,
  pickTrailer,
  pickLogo,
  pickHeroBackdrop,
} from "@/lib/tmdb";
import { prisma } from "@/lib/prisma";
import { LandscapeRow } from "@/components/ui/LandscapeRow";
import { BannerDesktop } from "@/components/ads/BannerDesktop";
import { MediaHero } from "@/components/ui/MediaHero";
import { PeopleRow } from "@/components/ui/PeopleRow";
import { EstadoPessoalProvider } from "@/components/ui/EstadoPessoal";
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
 * Pagina publica e igual para todo mundo: nada de sessao entra no render. O
 * estado do usuario chega depois, via EstadoPessoal.
 *
 * ISR de novo, mas com o custo sob controle — e nao pelo motivo que parecia.
 *
 * A tentativa anterior foi `force-dynamic` + `Cache-Control` no next.config.
 * Funciona em `next start` (o Next so define o header proprio quando a resposta
 * ainda nao tem um), mas NAO funciona na Vercel: medido em producao, a resposta
 * saia `private, no-cache, no-store` e `x-vercel-cache: MISS` em toda
 * requisicao. Ou seja, zerava ISR Write trocando por uma invocacao de funcao
 * por acesso — inclusive de bot. Nao repetir.
 *
 * Na Vercel, ISR E o cache de CDN de uma pagina: o hit e servido pela borda sem
 * tocar em compute. O que custava caro nao era o ISR, era a combinacao dele com
 * 25 mil URLs anunciadas no sitemap e TTL curto. Com o teto do sitemap
 * (@/lib/sitemap) e o TMDB em 24h, o pior caso vira ~1 escrita por titulo
 * realmente acessado por dia, contra as varias por titulo por dia de antes.
 *
 * 24h: a linha so muda quando o sync escreve, e o sync roda 1x/dia as 3h.
 */
export const revalidate = 86400;

/**
 * Vazio de proposito: nao prerendera nada no build (sao 25 mil filmes), mas e o
 * que faz a rota dinamica entrar no cache de rota. Sem isto o Next trata cada
 * /filme/:id como render sob demanda e devolve `no-store`.
 */
export async function generateStaticParams() {
  return [];
}

export async function generateMetadata({ params }: { params: { id: string } }) {
  const id = parseSeoParam(params.id);
  const filme = await prisma.filme.findUnique({
    where: { id },
    select: { titulo: true, tituloOriginal: true, sinopse: true, background: true, poster: true, ano: true },
  });
  if (!filme) return { title: "Filme não encontrado", robots: { index: false, follow: false } };

  // Intenção "assistir <título> online"; o template do layout acrescenta
  // " | Obaflix". A description combina a chamada de intenção com a sinopse real
  // (conteúdo único) — mesma string vai para OG/Twitter via mediaMetadata.
  const image = filme.background ?? filme.poster;
  return mediaMetadata({
    title: tituloFicha("filme", filme.titulo, filme.ano),
    description: descricaoFicha("filme", filme.titulo, filme.sinopse),
    keywords: tagsFicha("filme", filme.titulo, filme.tituloOriginal, filme.ano),
    path: catalogPath("filme", id, filme.titulo),
    image: image ? imgUrl(image, "original") : null,
    type: "video.movie",
  });
}

export default async function FilmePage({ params }: { params: { id: string } }) {
  const id = parseSeoParam(params.id);
  const filme = await prisma.filme.findUnique({
    where: { id },
    include: { generos: { include: { genero: true } } },
  });

  if (!filme) notFound();

  // Uma URL canônica por filme: qualquer slug divergente (ou o ID puro legado)
  // redireciona 308 para `<slug>--<id>`. O ID real continua sendo a identidade.
  const canonico = catalogSlugId(filme.titulo, filme.id);
  if (params.id !== canonico) permanentRedirect(catalogPath("filme", filme.id, filme.titulo));

  const generoIds = filme.generos.map((g: any) => g.generoId);

  // Fetch TMDB data + DB similares in parallel
  const [videos, credits, tmdbRecs, images, certificacao, dbSimilares] = await Promise.all([
    filme.tmdbId ? getMovieVideos(filme.tmdbId) : null,
    filme.tmdbId ? getMovieCredits(filme.tmdbId) : null,
    filme.tmdbId ? getMovieRecommendations(filme.tmdbId) : null,
    filme.tmdbId ? getMovieImages(filme.tmdbId) : null,
    filme.tmdbId ? getMovieCertification(filme.tmdbId) : null,
    prisma.filme.findMany({
      where: { id: { not: filme.id }, generos: { some: { generoId: { in: generoIds } } } },
      take: 20,
      // Sem urlDub/urlLeg: o card de similares nunca mostrou badge de audio, e
      // ler a URL aqui so serviria para ela vazar no payload do cliente.
      select: { id: true, titulo: true, poster: true, background: true, logo: true, ano: true, nota: true },
    }),
  ]);

  const trailer = pickTrailer(videos?.results);
  const cast = (credits?.cast ?? []).slice(0, 16);
  const directors = (credits?.crew ?? [])
    .filter((person) => person.job === "Director")
    .filter((person, index, all) => all.findIndex((item) => item.id === person.id) === index);

  // Logo transparente e backdrop sem texto queimado para o hero.
  const heroLogo = filme.logo ?? pickLogo(images);
  const heroBackdrop = filme.background ?? pickHeroBackdrop(images);

  // If TMDB has recommendations, try to match with our DB
  let recCards: any[] = [];
  if (tmdbRecs?.results?.length) {
    const tmdbIds = tmdbRecs.results.map((r: any) => String(r.id));
    const dbRecs = await prisma.filme.findMany({
      where: { tmdbId: { in: tmdbIds } },
      // Sem urlDub/urlLeg: o card de similares nunca mostrou badge de audio, e
      // ler a URL aqui so serviria para ela vazar no payload do cliente.
      select: { id: true, titulo: true, poster: true, background: true, logo: true, ano: true, nota: true },
    });
    recCards = dbRecs.map((f) => ({ ...f, tipo: "filme" as const }));
  }

  const similares = (recCards.length > 0 ? recCards : dbSimilares).map((f) => ({
    ...f,
    tipo: "filme" as const,
  }));

  const canonicalUrl = absoluteUrl(catalogPath("filme", filme.id, filme.titulo));
  const generosLinks = filme.generos.map((g: any) => ({ id: g.generoId, nome: g.genero.nome }));
  const genres = filme.generos.map((item: any) => item.genero.nome);

  // Frase derivada SÓ de dados reais (ano, duração, gêneros). Sem inventar nada:
  // se não houver dado, a frase não aparece.
  const duracaoTxt = filme.duracao
    ? filme.duracao >= 60
      ? `${Math.floor(filme.duracao / 60)}h ${filme.duracao % 60}min`
      : `${filme.duracao}min`
    : null;
  const partesDescricao = [
    filme.ano ? `de ${filme.ano}` : null,
    duracaoTxt ? `com ${duracaoTxt}` : null,
    genres.length ? `dos gêneros ${genres.slice(0, 3).join(", ")}` : null,
  ].filter(Boolean);
  const descricaoFilme = partesDescricao.length
    ? `${filme.titulo} é um filme ${partesDescricao.join(", ")}.`
    : null;

  const movieSchema = {
    "@context": "https://schema.org",
    "@type": "Movie",
    name: filme.titulo,
    alternateName: filme.tituloOriginal || undefined,
    description: filme.sinopse || undefined,
    image: filme.poster ? imgUrl(filme.poster, "w500") : undefined,
    dateCreated: filme.ano ? String(filme.ano) : undefined,
    duration: filme.duracao ? `PT${Math.floor(filme.duracao / 60)}H${filme.duracao % 60}M` : undefined,
    genre: genres,
    contentRating: certificacao || undefined,
    director: directors.map(person => ({ "@type": "Person", name: person.name })),
    actor: cast.map((person: any) => ({ "@type": "Person", name: person.name })),
    aggregateRating: filme.nota && filme.voteCount && filme.voteCount > 0 ? {
      "@type": "AggregateRating",
      ratingValue: filme.nota,
      bestRating: 10,
      worstRating: 0,
      ratingCount: filme.voteCount,
    } : undefined,
    url: canonicalUrl,
    identifier: filme.imdbId || filme.tmdbId || filme.id,
    inLanguage: "pt-BR",
  };
  // Início › Filmes › Título: /filmes agora é página pública (Fase 2), então
  // vira degrau real. Visual e JSON-LD concordam.
  const breadcrumbSchema = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Início", item: absoluteUrl("/") },
      { "@type": "ListItem", position: 2, name: "Filmes", item: absoluteUrl("/filmes") },
      { "@type": "ListItem", position: 3, name: filme.titulo, item: canonicalUrl },
    ],
  };

  return (
    <EstadoPessoalProvider conteudoId={filme.id} tipo="filme">
    <AcquisitionProvider streamingAberto={WEB_STREAMING_ENABLED}>
    <div className="min-h-screen">
      <JsonLd data={[movieSchema, breadcrumbSchema]} />

      <ConviteAquisicao posicao="filme" variante="android-topo" titulo={filme.titulo} />
      <MediaHero
        conteudoId={filme.id}
        tipo="filme"
        titulo={filme.titulo}
        heading={`Assistir ${filme.titulo} online`}
        tituloOriginal={filme.tituloOriginal}
        backdrop={heroBackdrop}
        logo={heroLogo}
        sinopse={filme.sinopse}
        ano={filme.ano}
        certificacao={certificacao}
        nota={filme.nota}
        imdbId={filme.imdbId}
        duracaoMin={filme.duracao}
        top250={filme.top250}
        generos={filme.generos.map((g: any) => ({ id: g.generoId, nome: g.genero.nome }))}
        watchHref={`/assistir/filme/${filme.id}`}
        trailerKey={trailer?.key}
        dub={Boolean(filme.urlDub?.trim())}
        leg={Boolean(filme.urlLeg?.trim())}
        shareUrl={canonicalUrl}
      />

      {/* Abaixo do hero, no fluxo: não cobre Assistir/Trailer nem as informações.
          Só no app Windows; em qualquer outro ambiente não renderiza nada. */}
      <ConviteAquisicao posicao="filme" variante="desktop" />
      <BannerDesktop posicao="detalhe" />

      <div className="px-4 pb-4 md:px-14">
        <Breadcrumbs items={[{ label: "Início", href: "/" }, { label: "Filmes", href: "/filmes" }, { label: filme.titulo }]} />

        <PeopleRow
          title="Direção"
          people={directors.map((person) => ({ ...person, role: "Diretor(a)" }))}
        />
        <PeopleRow
          title="Elenco principal"
          people={cast.map((person) => ({ ...person, role: person.character }))}
        />
      </div>

      {/* Conteúdos parecidos: cards são links HTML reais para as fichas. */}
      {similares.length > 0 && (
        <div className="pt-4">
          <LandscapeRow titulo={`Conteúdos parecidos com ${filme.titulo}`} items={similares} />
        </div>
      )}

      <FichaSeoExtra
        titulo={filme.titulo}
        tipo="filme"
        generos={generosLinks}
        extra={descricaoFilme}
        dataCatalogo={filme.createdAt}
        perguntas={[
          ["Em que ano o filme foi lançado?", filme.ano ? String(filme.ano) : null],
          [`Qual é a duração de ${filme.titulo}?`, duracaoTxt],
          ["Quem está no elenco principal?", cast.slice(0, 5).map(person => person.name).join(", ")],
          ["Quem dirigiu o filme?", directors.map(person => person.name).join(", ")],
        ]}
        dub={Boolean(filme.urlDub?.trim())}
        leg={Boolean(filme.urlLeg?.trim())}
      />
    </div>
    </AcquisitionProvider>
    </EstadoPessoalProvider>
  );
}
