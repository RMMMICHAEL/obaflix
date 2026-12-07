/** Tags editoriais relacionadas ao conteúdo. Google Search ignora meta keywords. */
export const MARCA_TAGS = ["Obaflix", "Oba Flix", "Obafix", "Obaflix Oficial", "Obaflix App", "Obaflix Google Play"] as const;
export const HOME_TAGS = [...MARCA_TAGS, "filmes", "séries", "animes", "desenhos", "aplicativo Android", "Android TV", "TV Box", "Windows"];
export function tagsUnicas(values: (string | null | undefined)[]): string[] {
  const seen=new Set<string>();
  return values.flatMap(value => {
    const tag=value?.trim();
    if(!tag || seen.has(tag.toLocaleLowerCase("pt-BR"))) return [];
    seen.add(tag.toLocaleLowerCase("pt-BR"));
    return [tag];
  });
}
export function tagsFicha(tipo: string, titulo: string, original?: string | null, ano?: number | null) {
  const niche=tipo==="anime"?"anime":tipo==="desenho"?"desenho":tipo==="serie"?"série":"filme";
  return tagsUnicas(["Obaflix",titulo,original,ano ? titulo+" "+ano : null,niche,niche+" "+titulo,titulo+" sinopse",titulo+" elenco",niche==="filme"?null:titulo+" episódios"]);
}
const CATEGORIAS: Record<string,string[]> = {
  "/filmes":["filmes","lançamentos de filmes","sinopses","cinema","gêneros de filmes"],
  "/series":["séries","temporadas","episódios","séries populares"],
  "/animes":["animes","episódios de anime","temporadas de anime"],
  "/desenhos":["desenhos","animações","desenhos animados"],
  "/melhores":["filmes populares","séries populares","recomendações de filmes e séries"],
};
export function tagsCategoria(path:string) {return tagsUnicas(["Obaflix",...(CATEGORIAS[path]??[])]);}
export function tagsGenero(nome:string) {return tagsUnicas(["Obaflix",nome,"filmes de "+nome,"séries de "+nome]);}
