/** Segmentação somente de apresentação no navegador, não é autenticação. */
export type CanalWeb = "android" | "desktop" | null;
export type PosicaoAquisicao = "home" | "filme" | "serie" | "catalogo" | "modal" | "ficha";

export function canalAquisicao(ua: string, navegadorComum: boolean, largura: number): CanalWeb {
  if (!navegadorComum || /Obaflix(?:App|Play|Desktop|TV)\//i.test(ua)) return null;
  if (/Android/i.test(ua)) {
    if (/Android TV|Google TV|Smart-TV|HbbTV|AFT[A-Z0-9]+|TV Box|BRAVIA/i.test(ua)) return null;
    return /Mobile/i.test(ua) || largura < 1024 ? "android" : null;
  }
  if (/iPhone|iPad|iPod|Mobile|Tablet|Smart-TV|HbbTV/i.test(ua)) return null;
  return /Windows NT/i.test(ua) && largura >= 1024 ? "desktop" : null;
}

/** Identifica campanha e posição sem dados pessoais nem URL da página visitada. */
export function linkPlayAquisicao(base: string, posicao: PosicaoAquisicao): string {
  const url = new URL(base);
  url.searchParams.set("referrer", new URLSearchParams({
    utm_source: "obaflix_site",
    utm_medium: "web",
    utm_campaign: "aquisicao_android",
    utm_content: posicao,
  }).toString());
  return url.toString();
}
