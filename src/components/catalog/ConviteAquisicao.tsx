"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { GOOGLE_PLAY_ANDROID_URL } from "@/config/downloads";
import { ehNavegadorComum } from "@/config/client-surface";
import { canalAquisicao, linkPlayAquisicao, type CanalWeb, type PosicaoAquisicao } from "@/lib/aquisicaoWeb";
import { Download, Smartphone, X } from "lucide-react";

export function useCanalAquisicao() {
  const pathname = usePathname();
  const [canal, setCanal] = useState<CanalWeb>(null);
  useEffect(() => {
    const atualizar = () => {
      try { setCanal(canalAquisicao(navigator.userAgent, ehNavegadorComum(pathname), window.innerWidth)); }
      catch { setCanal(null); }
    };
    atualizar();
    window.addEventListener("resize", atualizar);
    return () => window.removeEventListener("resize", atualizar);
  }, [pathname]);
  return canal;
}

/** CTA direto para a loja no Android; demais plataformas mantêm a seção de downloads. */
export function BotaoDownloadPrincipal({ className, compacto=false }: { className: string; compacto?: boolean }) {
  const android=useCanalAquisicao()==="android";
  return <a className={className} href={android?linkPlayAquisicao(GOOGLE_PLAY_ANDROID_URL,"home"):"#baixar"}>
    <Download size={compacto?16:19} aria-hidden />
    {android ? (compacto?"Google Play":"Instalar na Google Play") : "Baixar agora"}
  </a>;
}

/** Segundo CTA junto ao título, mesmo que o visitante tenha dispensado a faixa. */
export function BotaoPlayFicha({ posicao }: { posicao: "filme" | "serie" }) {
  const canal=useCanalAquisicao();
  if(canal!=="android") return null;
  return <a href={linkPlayAquisicao(GOOGLE_PLAY_ANDROID_URL,posicao)} rel="noopener nofollow"
    className="mb-4 inline-flex min-h-[48px] w-full max-w-sm items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-3 text-sm font-extrabold text-white shadow-lg shadow-red-950/40 hover:bg-red-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
    <Download size={19} aria-hidden /> Instalar Obaflix na Google Play
  </a>;
}

/** Faixa em fluxo normal, sem bloquear a página nem redirecionar automaticamente. */
export function ConviteAquisicao({ posicao, variante="ambos", titulo }: { posicao: PosicaoAquisicao; variante?: "android-topo" | "desktop" | "ambos"; titulo?: string }) {
  const canal = useCanalAquisicao();
  const [fechado, setFechado] = useState(false);
  const pathname=usePathname();
  const key="obaflix_convite_v2_"+(canal||"nenhum");
  useEffect(() => {
    try { setFechado(sessionStorage.getItem(key) === "1"); } catch { setFechado(false); }
  }, [key, pathname]);
  if (!canal || fechado || (variante==="android-topo"&&canal!=="android") || (variante==="desktop"&&canal!=="desktop")) return null;
  const fechar = () => {
    setFechado(true);
    try { sessionStorage.setItem(key, "1"); } catch {}
  };
  if(canal==="android") return (
    <div className={variante==="android-topo"&&posicao!=="home"?"relative z-10 bg-zinc-950 px-3 pb-2 pt-20":"relative z-10 px-3 py-3"}>
      <aside aria-label="Instalar aplicativo Obaflix" className="mx-auto max-w-xl rounded-2xl border border-red-500/50 bg-zinc-900 p-3 text-white shadow-lg shadow-black/30">
        <div className="flex items-center gap-3">
          <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-red-600"><Smartphone size={24} aria-hidden /></div>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-bold uppercase tracking-wide text-red-400">Aplicativo oficial</p>
            <p className="text-base font-extrabold">Obaflix para Android</p>
            <p className="truncate text-xs text-zinc-300" title={titulo}>{titulo ? "Conheça o app para "+titulo : "Filmes, séries e animes no celular"}</p>
          </div>
          <button type="button" onClick={fechar} aria-label="Fechar convite" className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-zinc-300 hover:bg-white/10"><X size={18}/></button>
        </div>
        <a href={linkPlayAquisicao(GOOGLE_PLAY_ANDROID_URL,posicao)} rel="noopener nofollow"
          className="mt-3 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-red-600 px-3 py-3 text-base font-extrabold text-white shadow-lg shadow-red-950/40 hover:bg-red-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
          <Download size={20} aria-hidden /> Baixar na Google Play
        </a>
        <p className="mt-1.5 text-center text-[11px] text-zinc-400">Você será direcionado à loja oficial.</p>
      </aside>
    </div>
  );
  return (
    <aside aria-label="Obaflix Cortes" className="mx-4 my-4 flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-zinc-900 p-3 text-white md:mx-14">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold">Cria vídeos sobre filmes e séries?</p>
        <p className="text-xs text-zinc-400">Conheça o Obaflix Cortes para Windows. Use conteúdo autorizado.</p>
      </div>
      <button type="button" onClick={fechar} aria-label="Fechar convite" className="rounded-lg px-3 py-2 text-lg text-zinc-300 hover:bg-white/10">×</button>
      <Link href="/cortes" className="w-full rounded-lg bg-red-600 px-4 py-2.5 text-center text-sm font-bold text-white hover:bg-red-500 sm:w-auto">Conhecer Obaflix Cortes</Link>
    </aside>
  );
}
