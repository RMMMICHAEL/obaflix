import { catalogPageMetadata } from "@/lib/seo";

export const metadata = catalogPageMetadata(
  "Assistir filmes online – Filmes para assistir hoje",
  "Veja onde assistir filmes online. Explore novidades, filmes dublados e legendados por gênero, com sinopse e elenco.",
  "/filmes",
);

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
