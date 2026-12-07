import type { Metadata } from "next";
import { Inter, Bebas_Neue } from "next/font/google";
import "./globals.css";
import { Providers } from "./providers";
import { Navbar } from "@/components/layout/Navbar";
import { AndroidShell } from "@/components/layout/AndroidShell";
import { APP_MODE_BOOTSTRAP_SCRIPT, AppModeProvider } from "@/components/layout/AppMode";
import { DesktopUpdateBanner } from "@/components/ui/DesktopUpdateBanner";
import { DesktopVersionGate } from "@/components/ui/DesktopVersionGate";
import { CliqueDesktop } from "@/components/ads/CliqueDesktop";
import { PlayerWakeLock } from "@/components/player/PlayerWakeLock";
import { MetaPixelConsent } from "@/components/analytics/MetaPixelConsent";
import { GoogleAnalyticsWeb } from "@/components/analytics/GoogleAnalyticsWeb";
import { JsonLd } from "@/components/seo/JsonLd";
import { absoluteUrl, DEFAULT_DESCRIPTION, SITE_NAME, SITE_URL } from "@/lib/seo";
import { getObaflixSurface } from "@/config/obaflix-surface";
import { GOOGLE_PLAY_ANDROID_URL } from "@/config/downloads";
import { HOME_TAGS } from "@/lib/seoTags";

// O catálogo e a sessão dependem de dados de runtime; não consultar Prisma no
// prerender torna o build reprodutível sem acesso a banco de produção.
export const dynamic = "force-dynamic";

const inter = Inter({ subsets: ["latin"] });

const bebas = Bebas_Neue({
  weight: "400",
  subsets: ["latin"],
  variable: "--font-bebas",
});

const adminSurface = getObaflixSurface() === "admin";

export const metadata: Metadata = adminSurface ? {
  title: "Obaflix Admin",
  description: "Painel operacional do Obaflix",
  robots: { index: false, follow: false, noarchive: true, nocache: true },
} : {
  metadataBase: new URL(SITE_URL),
  applicationName: SITE_NAME,
  title: {
    default: "Obaflix | Filmes, séries, animes e desenhos",
    template: "%s | Obaflix",
  },
  description: DEFAULT_DESCRIPTION,
  alternates: { canonical: "/" },
  category: "entertainment",
  keywords: HOME_TAGS,
  authors: [{ name: SITE_NAME, url: SITE_URL }],
  creator: SITE_NAME,
  publisher: SITE_NAME,
  formatDetection: { address: false, email: false, telephone: false },
  openGraph: {
    type: "website",
    locale: "pt_BR",
    url: "/",
    siteName: SITE_NAME,
    title: "Obaflix | Filmes, séries, animes e desenhos",
    description: DEFAULT_DESCRIPTION,
    images: [{ url: "/placeholder-bg.jpg", width: 1280, height: 720, alt: "Catálogo Obaflix" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Obaflix | Filmes, séries, animes e desenhos",
    description: DEFAULT_DESCRIPTION,
    images: ["/placeholder-bg.jpg"],
  },
  verification: process.env.GOOGLE_SITE_VERIFICATION
    ? { google: process.env.GOOGLE_SITE_VERIFICATION }
    : undefined,
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="pt-BR">
      <head>
        <link
          rel="preconnect"
          href="https://image.tmdb.org"
        />
        <link
          rel="dns-prefetch"
          href="https://image.tmdb.org"
        />
        {/* Marca o modo app antes da primeira pintura: sem isso o HTML do SSR
            mostra a navbar desktop por um instante junto da topbar mobile. */}
        <script dangerouslySetInnerHTML={{ __html: APP_MODE_BOOTSTRAP_SCRIPT }} />
      </head>

      <body
        className={`${inter.className} ${bebas.variable} bg-zinc-950 text-white min-h-screen`}
      >
        {!adminSurface && <JsonLd
          data={[
            {
              "@context": "https://schema.org",
              "@type": "Organization",
              name: SITE_NAME,
              url: SITE_URL,
              logo: absoluteUrl("/favicon.ico"),
              sameAs: [GOOGLE_PLAY_ANDROID_URL],
            },
            {
              "@context": "https://schema.org",
              "@type": "WebSite",
              name: SITE_NAME,
              alternateName: "Oba Flix",
              url: SITE_URL,
              inLanguage: "pt-BR",
            },
          ]}
        />}
        {!adminSurface && <MetaPixelConsent />}
        {!adminSurface && <GoogleAnalyticsWeb />}
        <Providers>
          {adminSurface ? <main>{children}</main> : <AppModeProvider>
            <PlayerWakeLock />
            <AndroidShell />
            <Navbar />
            <main>{children}</main>
            <DesktopVersionGate />
            <DesktopUpdateBanner />
            <CliqueDesktop />
          </AppModeProvider>}
        </Providers>
      </body>
    </html>
  );
}
