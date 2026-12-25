"use client";

import Link from "next/link";
import { FormEvent, useEffect, useRef, useState } from "react";

/** Os mesmos três planos e a mesma cobrança Pix do aplicativo (`/api/billing/premium-pix`). */

type Preco = { id: string; rotulo: string; duracaoDias: number | null; duracaoMeses: number | null; precoCentavos: number };
type Chave = "mensal" | "trimestral" | "anual";
type Cotacao = { plano: Chave; valorCentavos: number; taxaPagamentoCentavos: number };
type Pix = { pedidoId: string; copiaECola: string; qrCodePngBase64: string; valorCentavos: number };
type Vitrine = { posters: string[]; filmes: number; series: number };

const NOME: Record<Chave, string> = { mensal: "Mensal", trimestral: "Trimestral", anual: "Anual" };
const DIAS: Record<Chave, number> = { mensal: 30, trimestral: 90, anual: 365 };
const MESES: Record<Chave, number> = { mensal: 1, trimestral: 3, anual: 12 };
// No celular o anual vem primeiro; no computador, no meio.
const ORDEM: Record<Chave, string> = { anual: "order-1 md:order-2", trimestral: "order-2 md:order-3", mensal: "order-3 md:order-1" };

const chaveDe = (preco: Preco): Chave => preco.duracaoMeses === 12 ? "anual" : preco.duracaoMeses === 1 ? "mensal" : "trimestral";
const reais = (centavos: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(centavos / 100);
const capa = (poster: string) => poster.startsWith("http") ? poster.replace("/w500/", "/w342/") : `https://image.tmdb.org/t/p/w342${poster}`;
/** Só volta para uma página de reprodução do próprio site. */
const destino = () => {
  const voltar = new URLSearchParams(window.location.search).get("voltar") ?? "";
  return voltar.startsWith("/assistir/") ? voltar : "/";
};
const json = (url: string) => fetch(url).then((r) => (r.ok ? r.json() : null)).catch(() => null);

// O trimestral tem total fixo no servidor e não aceita o campo.
const corpoDoPedido = (c: Cotacao, pagador?: object) =>
  JSON.stringify({ plano: c.plano, ...(c.plano === "trimestral" ? {} : { valorCentavos: c.valorCentavos }), ...pagador });

const enviar = (body: string) =>
  fetch("/api/billing/premium-pix", { method: "POST", headers: { "Content-Type": "application/json" }, body });

export function PlanosPremium({ precos, assinante }: { precos: Preco[]; assinante: boolean }) {
  const [escolhido, setEscolhido] = useState<Chave>("anual");
  const [cotacao, setCotacao] = useState<Cotacao | null>(null);
  const [pix, setPix] = useState<Pix | null>(null);
  const [aviso, setAviso] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [copiado, setCopiado] = useState(false);
  const [titulo, setTitulo] = useState("");
  const [vitrine, setVitrine] = useState<Vitrine>({ posters: [], filmes: 0, series: 0 });
  const pagamento = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const [, , tipo, id] = destino().split("/");
    if (id) json(`/api/${tipo === "serie" ? "series" : "filmes"}/${encodeURIComponent(id)}`).then((c) => setTitulo(c?.titulo ?? ""));
    Promise.all([json("/api/filmes?ordem=popular"), json("/api/series")]).then(([f, s]) => setVitrine({
      posters: (f?.filmes ?? []).map((x: { poster?: string }) => x.poster).filter(Boolean).slice(0, 8).map(capa),
      filmes: f?.total ?? 0,
      series: s?.total ?? 0,
    }));
  }, []);

  useEffect(() => {
    if (cotacao || aviso) pagamento.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [cotacao, pix, aviso]);

  useEffect(() => {
    if (!pix) return;
    const timer = setInterval(async () => {
      const pedido = await fetch(`/api/billing/orders/${pix.pedidoId}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null)).catch(() => null);
      if (pedido?.status === "PAGO") window.location.assign(destino());
    }, 5000);
    return () => clearInterval(timer);
  }, [pix]);

  function selecionar(plano: Chave) {
    setEscolhido(plano); setCotacao(null); setPix(null); setAviso(""); setCopiado(false);
  }

  async function continuar() {
    setAviso(""); setOcupado(true);
    try {
      const r = await fetch(`/api/billing/premium-pix?plano=${escolhido}`, { cache: "no-store" });
      if (r.status === 401) {
        const aqui = window.location.pathname + window.location.search;
        window.location.assign(`/login?callbackUrl=${encodeURIComponent(aqui)}`);
        return;
      }
      if (!r.ok) throw new Error();
      const nova: Cotacao = { ...(await r.json()), plano: escolhido };
      // Quem já abriu um Pix recebe o mesmo de volta, sem digitar os dados de novo.
      const aberto = await enviar(corpoDoPedido(nova));
      if (aberto.status === 201) setPix(await aberto.json());
      setCotacao(nova);
    } catch {
      setAviso("Este plano está indisponível para a sua conta no momento.");
    } finally { setOcupado(false); }
  }

  async function pagar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (!cotacao) return;
    setAviso(""); setOcupado(true);
    try {
      const r = await enviar(corpoDoPedido(cotacao, Object.fromEntries(new FormData(evento.currentTarget))));
      if (r.status === 201) setPix(await r.json());
      else if (r.status === 400) setAviso("Confira o nome completo, o CPF e o telefone com DDD.");
      else if (r.status === 409) setAviso("Já existe um pagamento em andamento nesta conta. Aguarde alguns minutos ou fale com o suporte.");
      else if (r.status === 429) setAviso("Muitas tentativas. Aguarde um pouco e tente de novo.");
      else setAviso("Não foi possível gerar o Pix. Tente novamente mais tarde.");
    } catch {
      setAviso("Sem conexão. Tente novamente.");
    } finally { setOcupado(false); }
  }

  const planos = precos.map((preco) => ({ ...preco, chave: chaveDe(preco) }));
  const mensal = planos.find((p) => p.chave === "mensal")?.precoCentavos ?? 0;
  const economia = (chave: Chave, centavos: number) =>
    mensal ? Math.floor((1 - centavos / (mensal * MESES[chave])) * 100) : 0;
  const atual = planos.find((p) => p.chave === escolhido);
  const milhares = (n: number) => Math.floor(n / 1000);
  const campo = "h-12 w-full rounded-xl border border-white/10 bg-zinc-900 px-4 text-white";
  const botao = "h-14 w-full rounded-2xl bg-[#e50914] text-base font-black text-white transition hover:brightness-110 disabled:opacity-60";

  return (
    <main className="min-h-screen bg-[#09090d] pb-12 text-center text-white">
      <div className="relative">
        <div aria-hidden className="flex h-44 justify-center gap-2 overflow-hidden opacity-60 md:h-72">
          {vitrine.posters.map((src) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={src} src={src} alt="" className="h-full w-28 shrink-0 rounded-lg object-cover md:w-48" />
          ))}
        </div>
        <div className="absolute inset-0 bg-gradient-to-b from-[#09090d]/20 to-[#09090d]" />
      </div>

      <header className="relative -mt-14 px-4">
        <span className="inline-block rounded-full bg-[#e50914] px-3 py-1 text-[11px] font-black uppercase tracking-wide">
          Falta só 1 passo para dar o play
        </span>
        <h1 className="mt-3 text-2xl font-black md:text-4xl">
          {assinante ? "Sua assinatura está ativa" : titulo ? `Continue assistindo ${titulo}` : "Assine o Obaflix"}
        </h1>
        <p className="mt-2 text-sm text-zinc-400 md:text-base">
          {vitrine.filmes >= 1000 && vitrine.series >= 1000
            ? `Mais de ${milhares(vitrine.filmes)} mil filmes e ${milhares(vitrine.series)} mil séries, sem anúncios.`
            : "Filmes e séries, sem anúncios."}
        </p>
      </header>

      <div className="mx-auto max-w-4xl px-4">
        {assinante ? (
          <button type="button" onClick={() => window.location.assign(destino())} className={`${botao} mt-8 max-w-md`}>Assistir agora</button>
        ) : (
          <>
            <div className="mt-8 grid gap-4 md:grid-cols-[1fr_1.18fr_1fr] md:items-center">
              {planos.map(({ id, chave, precoCentavos }) => {
                const ativo = escolhido === chave;
                const desconto = economia(chave, precoCentavos);
                return (
                  <button key={id} type="button" aria-pressed={ativo} disabled={ocupado} onClick={() => selecionar(chave)}
                    className={`${ORDEM[chave]} relative flex items-center justify-between gap-3 rounded-2xl border-2 px-4 py-4 text-left transition md:flex-col md:justify-center md:gap-2 md:text-center ${
                      chave === "anual" ? "md:py-9" : "md:py-6"} ${
                      ativo ? "border-[#e50914] bg-gradient-to-b from-[#2e0a0e] to-[#141419] shadow-[0_14px_50px_rgba(229,9,20,.32)]" : "border-zinc-800 bg-[#141419] hover:border-zinc-600"}`}>
                    {chave === "anual" && desconto > 0 && (
                      <span className="absolute -top-3 left-3 whitespace-nowrap rounded-full bg-[#e50914] px-3 py-1 text-[10px] font-black uppercase md:left-1/2 md:-translate-x-1/2">
                        Melhor escolha · economize {desconto}%
                      </span>
                    )}
                    <span className="md:contents">
                      <span className="block text-base font-bold md:text-sm md:uppercase md:tracking-widest md:text-zinc-400">{NOME[chave]}</span>
                      <span className="block text-xs font-bold text-[#ff5a63] md:order-3 md:text-sm">{reais(Math.round(precoCentavos / DIAS[chave]))} por dia</span>
                      {chave !== "mensal" && desconto > 0 && (
                        <span className="hidden text-xs text-zinc-500 md:order-4 md:block">
                          {chave === "anual" ? `equivale a ${reais(Math.round(precoCentavos / 12))} por mês` : `economize ${desconto}%`}
                        </span>
                      )}
                    </span>
                    <span className="text-right md:order-2 md:text-center">
                      {chave === "anual" && desconto > 0 && <s className="block text-xs text-zinc-500">{reais(mensal * 12)}</s>}
                      <strong className="text-xl font-black md:text-4xl">{reais(precoCentavos)}</strong>
                    </span>
                  </button>
                );
              })}
            </div>

            <div ref={pagamento} aria-live="polite" className="mx-auto mt-5 max-w-md">
              {aviso && <p className="mb-3 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-100">{aviso}</p>}

              {!cotacao && atual && (
                <button type="button" disabled={ocupado} onClick={continuar} className={botao}>
                  {ocupado ? "Carregando..." : `Liberar ${NOME[escolhido].toLowerCase()} por ${reais(atual.precoCentavos)}`}
                </button>
              )}

              {cotacao && !pix && (
                <form onSubmit={pagar} className="space-y-3">
                  <p className="text-sm text-zinc-300">
                    Total no Pix: <strong>{reais(cotacao.valorCentavos)}</strong>
                    {cotacao.taxaPagamentoCentavos > 0 && ` (inclui ${reais(cotacao.taxaPagamentoCentavos)} de taxa de pagamento)`}
                  </p>
                  <input name="nome" required autoComplete="name" aria-label="Nome completo" placeholder="Nome completo" className={campo} />
                  <input name="documento" required inputMode="numeric" aria-label="CPF" placeholder="CPF" className={campo} />
                  <input name="telefone" required inputMode="tel" autoComplete="tel-national" aria-label="Telefone com DDD" placeholder="Telefone com DDD" className={campo} />
                  <button disabled={ocupado} className={botao}>{ocupado ? "Gerando..." : "Gerar Pix"}</button>
                </form>
              )}

              {pix && (
                <div className="space-y-4">
                  <p>Pague <strong>{reais(pix.valorCentavos)}</strong> no Pix. A liberação é automática.</p>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`data:image/png;base64,${pix.qrCodePngBase64}`} alt="QR Code do Pix" width={256} height={256} className="mx-auto rounded-xl bg-white" />
                  <p className="break-all rounded-xl bg-zinc-900 p-3 text-xs text-zinc-400">{pix.copiaECola}</p>
                  <button type="button" className={botao}
                    onClick={() => navigator.clipboard.writeText(pix.copiaECola).then(() => setCopiado(true), () => {})}>
                    {copiado ? "Código copiado" : "Copiar código Pix"}
                  </button>
                </div>
              )}
              <p className="mt-3 text-xs text-zinc-500">🔒 Pix seguro · Sem cobrança automática · 7 dias para desistir, por lei</p>
            </div>
          </>
        )}

        <ul className="mt-8 grid grid-cols-2 gap-3 md:grid-cols-4">
          {[["Sem anúncios", "Do começo ao fim"], ["Filmes e séries", "Catálogo completo"], ["Libera na hora", "Pagou, deu o play"], ["Sem contrato", "Renova só se quiser"]].map(([forte, texto]) => (
            <li key={forte} className="rounded-xl border-t-[3px] border-[#e50914] bg-[#141419] px-2 py-4 text-xs text-zinc-400">
              <b className="mb-1 block text-sm text-white">{forte}</b>{texto}
            </li>
          ))}
        </ul>

        <p className="mt-8 border-t border-white/10 pt-4 text-sm text-zinc-500">
          Quer criar cortes de vídeo?{" "}
          <Link href="/planos?familia=cortes" className="text-zinc-200 underline">Conheça o Obaflix Cortes</Link>
        </p>
      </div>
    </main>
  );
}
