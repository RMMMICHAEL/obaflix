/**
 * Hosts autorizados como iframe de fallback.
 *
 * Ficavam embutidos aqui, e por isso o header CSP publicava a lista de
 * provedores em TODA resposta — inclusive para visitante anônimo na home, que
 * nunca chega perto de um player. Agora vêm de PLAYER_FRAME_HOSTS (lista
 * separada por vírgula, sem esquema), e o header só é emitido nas rotas que
 * realmente montam iframe.
 *
 * Sem a variável configurada vale a lista abaixo, que é a que já estava em uso.
 * Deixar o padrão vazio seria uma quebra silenciosa: servidores sem extrator
 * caem no iframe e sumiriam do menu sem erro visível — foi exatamente o caso de
 * strmup e vidnest. A variável existe para estreitar a lista por deploy, nunca
 * para ser o único lugar que a define.
 */
const FRAME_HOSTS_PADRAO = [
  "playhide.shop", "luluvdo.com", "lulu.gg", "streamwish.com", "playerwish.com",
  "hlswish.com", "superflixapi.pro", "superflixapi.beer", "strmup.to", "vidnest.live", "embedplayer2.xyz",
];

const frameSrc = (process.env.PLAYER_FRAME_HOSTS
  ? process.env.PLAYER_FRAME_HOSTS.split(",").map((h) => h.trim()).filter(Boolean)
  : FRAME_HOSTS_PADRAO)
  .flatMap((h) => h === "embedplayer2.xyz" ? [`https://${h}`] : [`https://${h}`, `https://*.${h}`])
  .join(" ") || "'none'";

/**
 * Superfície administrativa (OBAFLIX_SURFACE=admin): APIs públicas e sitemap
 * não existem ali. Páginas são barradas pelo middleware; APIs ficam fora do
 * matcher dele de propósito (custo por requisição), então o bloqueio é aqui,
 * no build, sem custo de runtime. Destino inexistente → 404 do Next.
 * A lista de prefixos permitidos espelha `isAllowedOnAdminSurface`.
 */
const ADMIN_SURFACE = process.env.OBAFLIX_SURFACE === "admin";
const BLOQUEADO_NA_SUPERFICIE_ADMIN = "/_superficie-admin/nao-encontrado";

/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  async rewrites() {
    if (!ADMIN_SURFACE) return [];
    return {
      beforeFiles: [
        { source: "/api/:rota((?!admin/|admin$|auth/|auth$|integracoes/|integracoes$).*)", destination: BLOQUEADO_NA_SUPERFICIE_ADMIN },
        { source: "/api/auth/cadastro", destination: BLOQUEADO_NA_SUPERFICIE_ADMIN },
        { source: "/filme/:path*", destination: BLOQUEADO_NA_SUPERFICIE_ADMIN },
        { source: "/serie/:path*", destination: BLOQUEADO_NA_SUPERFICIE_ADMIN },
        { source: "/sitemap.xml", destination: BLOQUEADO_NA_SUPERFICIE_ADMIN },
        { source: "/sitemap/:shard*", destination: BLOQUEADO_NA_SUPERFICIE_ADMIN },
      ],
      afterFiles: [],
      fallback: [],
    };
  },
  images: {
    unoptimized: true,
    remotePatterns: [
      { protocol: "https", hostname: "image.tmdb.org" },
      { protocol: "https", hostname: "lh3.googleusercontent.com" },
    ],
  },
  async headers() {
    const baseHeaders = [
      { key: "X-Frame-Options", value: "SAMEORIGIN" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-DNS-Prefetch-Control", value: "off" },
      { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      {
        key: "Strict-Transport-Security",
        value: "max-age=63072000; includeSubDomains; preload",
      },
    ];

    // connect-src 'self' garante que fetch/XHR so va para nossa propria API.
    const csp = (frame) => ({
      key: "Content-Security-Policy",
      value: [
        "default-src 'self'",
        // Scripts: nosso app + JW Player CDN + Chromecast SDK
        "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://ssl.p.jwpcdn.com https://www.gstatic.com https://connect.facebook.net https://www.googletagmanager.com",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob: https://image.tmdb.org https://lh3.googleusercontent.com https://www.facebook.com https://*.google-analytics.com https://*.googletagmanager.com",
        `frame-src ${frame}`,
        // HLS.js baixa segmentos diretamente dos CDNs dinamicos dos provedores.
        "connect-src 'self' https:",
        // A reproducao nativa tambem pode consumir midia HTTPS diretamente.
        "media-src 'self' blob: https:",
        "worker-src 'self' blob:",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'self'",
        "upgrade-insecure-requests",
      ].join("; "),
    });

    // Duas regras que NAO se sobrepoem: a segunda usa lookahead negativo para
    // excluir as rotas de reproducao. Sem isso, duas regras casariam no mesmo
    // caminho e a precedencia entre elas ficaria implicita.
    //
    // Servidores sem extrator nativo caem no iframe; se o host nao estiver em
    // PLAYER_FRAME_HOSTS o player some sem erro visivel (foi o caso de
    // strmup/vidnest, servidores 3 e 4 de varias series).
    //
    // Só /assistir/* monta iframe de provedor. /player usa <video> via
    // StreamPlayer e não precisa da lista — fica na regra restritiva.
    // NAO adicionar `Cache-Control` de pagina aqui. Foi tentado para /filme e
    // /serie e nao funciona na Vercel: o header do next.config vence em
    // `next start`, mas em producao a resposta volta `private, no-cache,
    // no-store` com `x-vercel-cache: MISS` em toda requisicao — medido. Numa
    // pagina, o cache de CDN da Vercel e o proprio ISR (`revalidate`).
    return [
      { source: "/assistir/:path*", headers: [...baseHeaders, csp(frameSrc)] },
      { source: "/((?!assistir).*)", headers: [...baseHeaders, csp("'none'")] },
    ];
  },
};

export default nextConfig;
