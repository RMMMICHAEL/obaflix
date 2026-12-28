import { catalogPageMetadata } from "@/lib/seo";

export const metadata = catalogPageMetadata(
  "Assistir séries online – Séries para assistir hoje",
  "Descubra onde assistir séries online, confira as temporadas e encontre episódios dublados e legendados no Obaflix.",
  "/series",
);

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
