import { ColecaoCatalogo, metadataColecao } from "@/components/catalog/ColecaoCatalogo";

export const revalidate = 21600;
export async function generateStaticParams() { return []; }
type Props = { params: { colecao: string[] } };

export function generateMetadata({ params }: Props) {
  return metadataColecao("filmes", params.colecao);
}

export default function Page({ params }: Props) {
  return <ColecaoCatalogo categoria="filmes" partes={params.colecao} />;
}
