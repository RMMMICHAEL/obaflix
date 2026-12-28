import { arquivosDosGuias, caminhosAgrupados } from "@/lib/sitemapGuias";
import { absoluteUrl, catalogIndexingEnabled } from "@/lib/seo";
import { contarCatalogo, respostaXml, SHARD_SIZE, sitemapIndex } from "@/lib/sitemap";

// Dinamica de proposito: nada de consultar o banco no build. O cache de 24h
// vem do `s-maxage` em respostaXml, entao o custo real e uma execucao por dia.
export const dynamic = "force-dynamic";

export async function GET() {
  const arquivos = [absoluteUrl("/sitemap/paginas.xml")];

  // Enquanto CONTENT_INDEXING_ENABLED estiver desligado o indice anuncia so as
  // paginas fixas: o catalogo nao aparece nem como URL ate a decisao de direitos.
  if (catalogIndexingEnabled) {
    try {
      const [filmes, series, guias, agrupados] = await Promise.all([
        contarCatalogo("filmes"),
        contarCatalogo("series"), arquivosDosGuias(), caminhosAgrupados(),
      ]);

      for (let n = 1; n <= Math.ceil(filmes / SHARD_SIZE); n += 1) {
        arquivos.push(absoluteUrl(`/sitemap/filmes-${n}.xml`));
      }
      for (let n = 1; n <= Math.ceil(series / SHARD_SIZE); n += 1) {
        arquivos.push(absoluteUrl(`/sitemap/series-${n}.xml`));
      }
      for (const tipo of ["temporadas", "episodios"] as const) {
        for (let n = 1; n <= guias[tipo]; n++) {
          arquivos.push(absoluteUrl(`/sitemap/${tipo}-${n}.xml`));
        }
      }
      if (agrupados.length) arquivos.push(absoluteUrl("/sitemap/grupos.xml"));
    } catch {
      // Não substituir um índice válido por um catálogo vazio durante uma falha.
      return new Response(null, { status: 503, headers: { "Cache-Control": "no-store" } });
    }
  }

  return respostaXml(sitemapIndex(arquivos));
}
