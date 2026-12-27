import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ler = (f: string) => readFileSync(f, "utf8");
const arquivos = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? arquivos(join(dir, e.name)) : [join(dir, e.name)],
  );

test("layout raiz não força render por acesso (anularia o cache das fichas)", () => {
  assert.doesNotMatch(ler("src/app/layout.tsx"), /^export const (dynamic|revalidate|fetchCache)\b/m);
});

test("fichas são cacheadas e não leem sessão, cookie nem cabeçalho", () => {
  for (const [pagina, ttl] of [["filme", 86400], ["serie", 21600]] as const) {
    const src = ler(`src/app/${pagina}/[id]/page.tsx`);
    assert.match(src, new RegExp(`^export const revalidate = ${ttl};`, "m"));
    assert.match(src, /export async function generateStaticParams/);
    assert.doesNotMatch(src, /getServerSession\(|cookies\(\)|headers\(\)|searchParams/);
  }
});

test("rotas de sessão e reprodução continuam dinâmicas", () => {
  for (const seg of ["admin", "assistir", "ativar", "cadastro", "checkout", "conta", "desktop-auth", "excluir-conta", "login", "parear", "planos", "player", "redefinir-senha"]) {
    assert.match(ler(`src/app/${seg}/layout.tsx`), /^export const dynamic = "force-dynamic";/m, seg);
  }
});

// Com a ficha cacheada, o prefetch padrão baixaria (e geraria) a página inteira
// de cada card visível.
test("links para fichas não pré-carregam", () => {
  const paraFicha = /href=\{(?:href|serieHref|detailHref|heroHref|watchUrl\(item\)|catalogPath\(|[^\n]*[`"]\/(?:filme|serie)\/)/;
  const semPrefetch = ["AwardRow", "ContinuarAssistindo", "EpisodioRecenteRow", "HeroSlider", "KidsHero", "LandscapeCard", "RankCard"]
    .map((n) => `src/components/ui/${n}.tsx`)
    .concat("src/components/landing/Vitrine.tsx", "src/components/android/AndroidContinueWatching.tsx", "src/app/android/page.tsx", "src/app/melhores/MelhoresClient.tsx");
  for (const f of arquivos("src").filter((f) => f.endsWith(".tsx"))) {
    const nome = f.replaceAll("\\", "/");
    if (!semPrefetch.includes(nome)) {
      assert.doesNotMatch(ler(f), /<Link\b[^>]*href=\{(?:catalogPath\(|[^}\n]*`\/(?:filme|serie)\/)/, nome);
    }
  }
  for (const f of semPrefetch) {
    for (const tag of ler(f).split("<Link").slice(1)) {
      const cabeca = tag.slice(0, 400).split("</Link>")[0];
      const href = cabeca.match(paraFicha)?.[0];
      // `/assistir` é dinâmica: o padrão do Next não baixa a página inteira.
      if (!href || cabeca.includes("/assistir/")) continue;
      if (f.endsWith("EpisodioRecenteRow.tsx") && href === "href={href") continue; // vai para /assistir
      if (f.endsWith("android/page.tsx") && href === "href={href") continue; // "Ver todos"
      assert.match(cabeca, /prefetch=\{false\}/, `${f}: ${href}`);
    }
  }
});

test("middleware não roda nas fichas, salvo no host duplicado; admin as bloqueia no build", async () => {
  const { config } = await import("../../middleware");
  const [paginas, filme, serie] = config.matcher as [string, { source: string; has: unknown[] }, { source: string; has: unknown[] }];
  for (const m of [filme, serie]) assert.deepEqual(m.has, [{ type: "host", value: "www.obaflixbr.com" }]);
  const regra = new RegExp(`^${paginas}$`);
  for (const caminho of ["/filme/x--1", "/serie/x--1"]) assert.equal(regra.test(caminho), false, caminho);
  for (const caminho of ["/", "/filmes", "/series", "/admin", "/assistir/filme/1", "/conta"]) assert.equal(regra.test(caminho), true, caminho);
  const next = ler("next.config.mjs");
  assert.match(next, /source: "\/filme\/:path\*", destination: BLOQUEADO_NA_SUPERFICIE_ADMIN/);
  assert.match(next, /source: "\/serie\/:path\*", destination: BLOQUEADO_NA_SUPERFICIE_ADMIN/);
});
