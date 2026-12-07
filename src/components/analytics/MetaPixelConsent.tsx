"use client";

import Script from "next/script";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ehNavegadorComum } from "@/config/client-surface";
import { GA_CONSENT_KEY, GA_CONSENT_EVENT } from "@/lib/ga4Web";
import { useEffect, useRef, useState } from "react";
import {
  CONSENTIMENTO_ANUNCIOS, EVENTO_PIXEL_PRONTO, EVENTO_PREFERENCIAS, META_PIXEL_ID, enviarEventoMeta, pixelPronto,
} from "@/lib/metaPixelCortes";

function limparCookiesOpcionais(prefixos: string[]) {
  for(const key of document.cookie.split(";").map(c=>c.trim().split("=")[0])) {
    if(!prefixos.some(p=>key===p || key.startsWith(p+"_"))) continue;
    document.cookie=key+"=; Max-Age=0; path=/; Secure; SameSite=Lax";
    document.cookie=key+"=; Max-Age=0; path=/; domain="+location.hostname+"; Secure; SameSite=Lax";
  }
}

const jaViu = () => {
  try { return ["granted","denied"].includes(localStorage.getItem(CONSENTIMENTO_ANUNCIOS)||"") && ["granted","denied"].includes(localStorage.getItem(GA_CONSENT_KEY)||""); } catch { return false; }
};

/** Botão do rodapé para reler o aviso. */
export function BotaoPreferenciasCookies({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <button type="button" className={className} style={style} onClick={() => window.dispatchEvent(new Event(EVENTO_PREFERENCIAS))}>
      Preferências de cookies
    </button>
  );
}

/**
 * Aviso único para cookies opcionais; não presume consentimento de avisos antigos.
 */
export function MetaPixelConsent() {
  const pathname = usePathname();
  const admin = pathname.startsWith("/admin");
  const [pronto, setPronto] = useState(false);
  const [permitido, setPermitido] = useState(false);
  const [web, setWeb] = useState(false);
  const [aberto, setAberto] = useState(false);
  const ultimaRota = useRef<string | null>(null);

  useEffect(() => {
    setWeb(ehNavegadorComum(pathname));
    try {
      const marketing=localStorage.getItem(CONSENTIMENTO_ANUNCIOS)==="granted";
      setPermitido(marketing);
      if(!marketing && ehNavegadorComum(pathname)) limparCookiesOpcionais(["_fbp","_fbc"]);
    } catch {}
    setAberto(!jaViu());
    const reabrir = () => setAberto(true);
    window.addEventListener(EVENTO_PREFERENCIAS, reabrir);
    return () => window.removeEventListener(EVENTO_PREFERENCIAS, reabrir);
  }, [pathname]);

  // Pixel pronto = fbq existe (o snippet oficial enfileira até a biblioteca baixar). Avisa quem aguardava.
  useEffect(() => {
    if (admin || !permitido || !web) return;
    let n = 0;
    const t = window.setInterval(() => {
      if (pixelPronto() || ++n > 50) {
        window.clearInterval(t);
        if (pixelPronto()) { setPronto(true); window.dispatchEvent(new Event(EVENTO_PIXEL_PRONTO)); }
      }
    }, 100);
    return () => window.clearInterval(t);
  }, [admin, permitido, web]);

  // Um PageView por rota (navegação), só com o Pixel pronto.
  useEffect(() => {
    if (admin || !permitido || !web || !pronto || ultimaRota.current === pathname) return;
    if (enviarEventoMeta("PageView")) ultimaRota.current = pathname;
  }, [admin, permitido, web, pronto, pathname]);

  if (admin || !web) return null;
  const escolher = (value: "granted" | "denied") => {
    try {
      localStorage.setItem(GA_CONSENT_KEY, value);
      localStorage.setItem(CONSENTIMENTO_ANUNCIOS, value);
    } catch { return; }
    if(value==="denied") {
      (window as unknown as { fbq?: (...args: unknown[]) => void }).fbq?.("consent","revoke");
      (window as unknown as Record<string, unknown>)["ga-disable-G-4FVJK0YC18"]=true;
      limparCookiesOpcionais(["_fbp","_fbc","_ga","_gid","_gat"]);
    }
    setPermitido(value==="granted");
    setAberto(false);
    window.dispatchEvent(new Event(GA_CONSENT_EVENT));
    if(value==="denied") location.reload();
  };

  return (
    <>
      {permitido && <Script id="meta-pixel" strategy="afterInteractive">{`!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','${META_PIXEL_ID}');`}</Script>}
      {aberto && (
        <div role="dialog" aria-label="Aviso de cookies" style={{ position: "fixed", left: 12, right: 12, bottom: 12, zIndex: 60, maxWidth: 560, margin: "0 auto", background: "#18181b", color: "#e4e4e7", border: "1px solid #3f3f46", borderRadius: 12, padding: 16, fontSize: 13 }}>
          <p>Usamos cookies essenciais e, com sua permissão, cookies de análise e publicidade para melhorar o site. Antes da escolha, a medição do Google é limitada, sem cookies de análise. Veja a <Link href="/privacidade" style={{ textDecoration: "underline" }}>Política de Privacidade</Link>.</p>
          <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
            <button type="button" onClick={()=>escolher("granted")} style={{ background: "#27272a", color: "#fff", borderRadius: 8, padding: "8px 14px", border: "1px solid #52525b" }}>Aceitar cookies</button>
            <button type="button" onClick={()=>escolher("denied")} style={{ background: "#27272a", color: "#fff", borderRadius: 8, padding: "8px 14px", border: "1px solid #52525b" }}>Somente essenciais</button>
          </div>
        </div>
      )}
    </>
  );
}
