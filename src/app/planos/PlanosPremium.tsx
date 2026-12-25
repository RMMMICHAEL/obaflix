"use client";

import { FormEvent, useEffect, useState } from "react";

/** Os mesmos três planos e a mesma cobrança Pix do aplicativo (`/api/billing/premium-pix`). */

type Preco = { id: string; rotulo: string; duracaoDias: number | null; duracaoMeses: number | null; precoCentavos: number };
type Chave = "mensal" | "trimestral" | "anual";
type Cotacao = { plano: Chave; valorCentavos: number; taxaPagamentoCentavos: number };
type Pix = { pedidoId: string; copiaECola: string; qrCodePngBase64: string; valorCentavos: number };

const chaveDe = (preco: Preco): Chave => preco.duracaoMeses === 12 ? "anual" : preco.duracaoMeses === 1 ? "mensal" : "trimestral";
const reais = (centavos: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(centavos / 100);
/** Só volta para uma página de reprodução do próprio site. */
const destino = () => {
  const voltar = new URLSearchParams(window.location.search).get("voltar") ?? "";
  return voltar.startsWith("/assistir/") ? voltar : "/";
};

// O trimestral tem total fixo no servidor e não aceita o campo.
const corpoDoPedido = (c: Cotacao, pagador?: object) =>
  JSON.stringify({ plano: c.plano, ...(c.plano === "trimestral" ? {} : { valorCentavos: c.valorCentavos }), ...pagador });

const enviar = (body: string) =>
  fetch("/api/billing/premium-pix", { method: "POST", headers: { "Content-Type": "application/json" }, body });

export function PlanosPremium({ precos, assinante }: { precos: Preco[]; assinante: boolean }) {
  const [cotacao, setCotacao] = useState<Cotacao | null>(null);
  const [pix, setPix] = useState<Pix | null>(null);
  const [aviso, setAviso] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [copiado, setCopiado] = useState(false);

  useEffect(() => {
    if (!pix) return;
    const timer = setInterval(async () => {
      const pedido = await fetch(`/api/billing/orders/${pix.pedidoId}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null)).catch(() => null);
      if (pedido?.status === "PAGO") window.location.assign(destino());
    }, 5000);
    return () => clearInterval(timer);
  }, [pix]);

  async function escolher(plano: Chave) {
    setAviso(""); setPix(null); setCotacao(null); setOcupado(true);
    try {
      const r = await fetch(`/api/billing/premium-pix?plano=${plano}`, { cache: "no-store" });
      if (r.status === 401) {
        const aqui = window.location.pathname + window.location.search;
        window.location.assign(`/login?callbackUrl=${encodeURIComponent(aqui)}`);
        return;
      }
      if (!r.ok) throw new Error();
      const nova: Cotacao = { ...(await r.json()), plano };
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

  if (assinante) {
    return <p className="rounded-2xl border border-white/10 bg-white/5 p-8 text-zinc-200">Sua assinatura está ativa. Bom filme!</p>;
  }

  const campo = "h-12 w-full rounded-xl border border-white/10 bg-zinc-900 px-4 text-white";
  return (
    <section>
      <div className="grid gap-5 sm:grid-cols-3">
        {precos.map((preco) => (
          <button key={preco.id} type="button" disabled={ocupado} onClick={() => escolher(chaveDe(preco))}
            aria-pressed={cotacao?.plano === chaveDe(preco)}
            className="rounded-[22px] border border-amber-400/40 bg-[#18181c] p-6 text-left transition hover:border-amber-400 aria-pressed:border-amber-400 aria-pressed:bg-amber-400/10">
            <span className="block text-sm text-zinc-400">{preco.rotulo}</span>
            <strong className="block text-3xl font-black text-amber-400">{reais(preco.precoCentavos)}</strong>
            <span className="mt-3 block text-sm font-bold">Assinar com Pix</span>
          </button>
        ))}
      </div>

      <div aria-live="polite">
        {aviso && <p className="mt-5 rounded-xl border border-red-500/20 bg-red-500/10 p-4 text-red-100">{aviso}</p>}

        {cotacao && !pix && (
          <form onSubmit={pagar} className="mx-auto mt-6 max-w-md space-y-3">
            <p className="text-sm text-zinc-300">
              Total no Pix: <strong>{reais(cotacao.valorCentavos)}</strong>
              {cotacao.taxaPagamentoCentavos > 0 && ` (inclui ${reais(cotacao.taxaPagamentoCentavos)} de taxa de pagamento)`}
            </p>
            <input name="nome" required autoComplete="name" aria-label="Nome completo" placeholder="Nome completo" className={campo} />
            <input name="documento" required inputMode="numeric" aria-label="CPF" placeholder="CPF" className={campo} />
            <input name="telefone" required inputMode="tel" autoComplete="tel-national" aria-label="Telefone com DDD" placeholder="Telefone com DDD" className={campo} />
            <button disabled={ocupado} className="h-12 w-full rounded-xl bg-amber-400 font-black text-black disabled:opacity-60">
              {ocupado ? "Gerando..." : "Gerar Pix"}
            </button>
          </form>
        )}

        {pix && (
          <div className="mx-auto mt-6 max-w-md space-y-4 text-center">
            <p>Pague <strong>{reais(pix.valorCentavos)}</strong> no Pix. A liberação é automática.</p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`data:image/png;base64,${pix.qrCodePngBase64}`} alt="QR Code do Pix" width={256} height={256} className="mx-auto rounded-xl bg-white" />
            <p className="break-all rounded-xl bg-zinc-900 p-3 text-xs text-zinc-400">{pix.copiaECola}</p>
            <button type="button" className="h-12 w-full rounded-xl bg-amber-400 font-black text-black"
              onClick={() => navigator.clipboard.writeText(pix.copiaECola).then(() => setCopiado(true), () => {})}>
              {copiado ? "Código copiado" : "Copiar código Pix"}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
