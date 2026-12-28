export const colecoes = [
  { categoria: "filmes", slug: "novidades", nome: "Filmes adicionados recentemente", tipo: "filme", audio: null },
  { categoria: "filmes", slug: "dublados", nome: "Filmes dublados", tipo: "filme", audio: "urlDub" },
  { categoria: "filmes", slug: "legendados", nome: "Filmes legendados", tipo: "filme", audio: "urlLeg" },
  { categoria: "series", slug: "novidades", nome: "Séries adicionadas recentemente", tipo: "serie", audio: null },
  { categoria: "series", slug: "dubladas", nome: "Séries dubladas", tipo: "serie", audio: "urlDub" },
  { categoria: "series", slug: "legendadas", nome: "Séries legendadas", tipo: "serie", audio: "urlLeg" },
  { categoria: "series", slug: "animes", nome: "Animes", tipo: "anime", audio: null },
  { categoria: "series", slug: "desenhos", nome: "Desenhos", tipo: "desenho", audio: null },
  { categoria: "series", slug: "animes-dublados", nome: "Animes dublados", tipo: "anime", audio: "urlDub" },
] as const;

// Limite defensivo de offset. A última página real termina no último item.
export const MAX_PAGINAS = 10000;

export type Categoria = "filmes" | "series";

export function resolverColecao(categoria: Categoria, partes: string[]) {
  const colecao = colecoes.find(c => c.categoria === categoria && c.slug === partes[0]);
  if (!colecao) return null;
  const pagina = partes.length === 1 ? 1 : Number(partes[2]);
  if (partes.length !== 1 && (partes.length !== 3 || partes[1] !== "pagina" ||
    String(pagina) !== partes[2] || !Number.isInteger(pagina) || pagina < 2 || pagina > MAX_PAGINAS)) return null;
  const url = (n: number) => `/${categoria}/${colecao.slug}` + (n === 1 ? "" : "/pagina/" + n);
  const titulo = colecao.nome + (colecao.audio ? " para assistir online" : "") + (pagina > 1 ? " – Página " + pagina : "");
  const descricao = !colecao.audio
    ? "Veja as últimas adições ao catálogo do Obaflix, das mais recentes às mais antigas."
    : colecao.tipo === "filme" ? "Escolha um filme e confira a sinopse, a duração e o elenco antes de assistir."
    : `A seleção inclui títulos com pelo menos um episódio ${colecao.audio === "urlDub" ? "dublado" : "legendado"}. Confira as opções de cada episódio na ficha.`;
  return { ...colecao, pagina, url, titulo, descricao };
}
