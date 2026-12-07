/** GA4 web: only explicitly consented, public funnel events. No personal or payment data. */
export const GA_ID = "G-4FVJK0YC18";
export const GTM_ID = "GTM-PPT2XDMB";
/** Switch only after the GTM container has been configured and verified. */
export function googleTagTransport(flag?: string): "gtm" | "direct" {
  return flag === "true" ? "gtm" : "direct";
}
const GTM_EVENTS = new Set(["page_view","play_store_click","cortes_click","cortes_cta_click","cortes_checkout_click","cortes_checkout_view"]);
export function gtmEvent(name: string, params: Record<string, unknown>) {
  if (!GTM_EVENTS.has(name)) return null;
  return { event: "obaflix_"+name, ga_event_name: name,
    produto: params.produto ?? null, posicao: params.posicao ?? null, plano: params.plano ?? null,
    page_location: params.page_location ?? null, page_referrer: params.page_referrer ?? null };
}
export const GA_HOST = "obaflix.vercel.app";
export const GA_CONSENT_KEY = "obaflix_analytics_v1";
export const GA_CONSENT_EVENT = "obaflix:cookie-choice";
export type GaConsent = "granted" | "denied" | null;
/** Pending choice: cookieless signals; explicit refusal: no measurement. */
export function gaConsentMode(choice: GaConsent): "full" | "limited" | "off" {
  return choice === "granted" ? "full" : choice === "denied" ? "off" : "limited";
}

export function gaAllowedPath(path: string): boolean {
  return /^\/(?:filmes|series|cortes(?:\/checkout)?|(?:filme|serie|genero)\/[a-z0-9_-]+)?$/i.test(path);
}
export function gaProduct(path: string) {
  return path === "/cortes" || path.startsWith("/cortes/") ? "cortes" : "obaflix";
}
export function gaMode(host: string, protocol: string, preview: boolean) {
  if (protocol === "https:" && host === GA_HOST) return "live";
  if (preview && (host === "127.0.0.1" || host === "localhost")) return "preview";
  return "off";
}
export function gaClick(href: string, origin: string, path: string, cta?: string) {
  let url: URL;
  try { url = new URL(href, origin); } catch { return null; }
  if (url.protocol === "https:" && url.hostname === "play.google.com" &&
      url.pathname === "/store/apps/details" && url.searchParams.get("id") === "com.obaflix") {
    const ref = new URLSearchParams(url.searchParams.get("referrer") || "");
    const pos = ref.get("utm_content");
    return { name: "play_store_click", params: { produto: "obaflix", posicao: pos && /^(home|filme|serie|catalogo|modal|ficha)$/.test(pos) ? pos : "outro" } };
  }
  if (url.origin !== origin) return null;
  if (url.pathname === "/cortes/checkout") {
    const plan = url.searchParams.get("planoId");
    return { name: "cortes_checkout_click", params: { produto: "cortes", plano: plan && /^(cortes-start|cortes-pro|cortes-ai)$/.test(plan) ? plan : "outro" } };
  }
  if (path !== "/cortes" && url.pathname === "/cortes") return { name: "cortes_click", params: { produto: "cortes" } };
  if (path === "/cortes" && cta && /^(header|hero|footer|plano-(start|pro|ai)-[a-z_-]+)$/.test(cta)) {
    return { name: "cortes_cta_click", params: { produto: "cortes", posicao: cta } };
  }
  return null;
}
