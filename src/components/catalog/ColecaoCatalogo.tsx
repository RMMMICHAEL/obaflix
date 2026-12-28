import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { catalogPageMetadata } from "@/lib/seo";
import { resolverColecao, MAX_PAGINAS, type Categoria } from "@/lib/colecoesCatalogo";
import { LandscapeCard } from "@/components/ui/LandscapeCard";
import { Breadcrumbs } from "@/components/seo/Breadcrumbs";

const tamanho = 24;
export function metadataColecao(categoria: Categoria, partes: string[]) {
  const c = resolverColecao(categoria, partes);
  if (!c) notFound();
  return catalogPageMetadata(c.titulo, c.descricao, c.url(c.pagina));
}

export async function ColecaoCatalogo({ categoria, partes }: { categoria: Categoria; partes: string[] }) {
  const c = resolverColecao(categoria, partes);
  if (!c) notFound();
  const fonte = c.audio ? { [c.audio]: { not: "" } } : { OR: [{ urlDub: { not: "" } }, { urlLeg: { not: "" } }] };
  const options = {
    select: { id: true, titulo: true, poster: true, background: true, logo: true, ano: true, nota: true },
    orderBy: [c.audio ? { popularidade: { sort: "desc" as const, nulls: "last" as const } } : { createdAt: "desc" as const }, { id: "asc" as const }],
    skip: (c.pagina - 1) * tamanho, take: tamanho + 1,
  };
  const valido = { id: { not: "" }, titulo: { not: "" } };
  const itens = c.tipo === "filme"
    ? await prisma.filme.findMany({ ...options, where: { ...valido, ...fonte } })
    : await prisma.serie.findMany({ ...options, where: { ...valido, tipo: c.tipo, episodios: { some: fonte } } });
  if (!itens.length) notFound();
  return (
    <div className="min-h-screen px-4 pb-16 pt-24 md:px-14">
      <Breadcrumbs items={[{ label: "Início", href: "/" }, { label: categoria === "filmes" ? "Filmes" : "Séries", href: "/" + categoria }, { label: c.nome }]} />
      <h1 className="text-2xl font-black text-white sm:text-3xl">{c.titulo}</h1>
      <p className="mb-6 mt-2 max-w-2xl text-sm text-zinc-300">{c.descricao}</p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {itens.slice(0, tamanho).map(item => <LandscapeCard key={item.id} {...item} tipo={c.tipo} layout="grid" />)}
      </div>
      <nav aria-label="Paginação" className="mt-8 flex flex-wrap items-center justify-center gap-5 text-sm text-white">
        {c.pagina > 1 && <Link className="p-3 underline" prefetch={false} href={c.url(c.pagina - 1)}>Anterior</Link>}
        <span aria-current="page">Página {c.pagina}</span>
        {itens.length > tamanho && c.pagina < MAX_PAGINAS && <Link className="p-3 underline" prefetch={false} href={c.url(c.pagina + 1)}>Próxima</Link>}
      </nav>
    </div>
  );
}
