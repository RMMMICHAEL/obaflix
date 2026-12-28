import { JsonLd } from "@/components/seo/JsonLd";

export function DuvidasFicha({ titulo, perguntas }: { titulo: string; perguntas: [string, string | null][] }) {
  const visiveis = perguntas.filter((p): p is [string, string] => Boolean(p[1]?.trim()));
  if (!visiveis.length) return null;
  return (
    <section className="mt-8 max-w-3xl">
      <h2 className="mb-3 text-lg font-bold text-white md:text-xl">Perguntas sobre {titulo}</h2>
      <JsonLd data={{
        "@context": "https://schema.org", "@type": "FAQPage",
        mainEntity: visiveis.map(([name, text]) => ({
          "@type": "Question", name, acceptedAnswer: { "@type": "Answer", text },
        })),
      }} />
      {visiveis.map(([pergunta, resposta]) => (
        <details key={pergunta} className="border-t border-white/10 py-3">
          <summary className="cursor-pointer font-medium text-zinc-100">{pergunta}</summary>
          <p className="mt-2 text-sm leading-relaxed text-zinc-300">{resposta}</p>
        </details>
      ))}
    </section>
  );
}
