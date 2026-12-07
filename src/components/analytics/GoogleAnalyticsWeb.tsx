"use client";
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { ehNavegadorComum } from "@/config/client-surface";
import { GA_ID, GTM_ID, googleTagTransport, gtmEvent, GA_CONSENT_KEY, GA_CONSENT_EVENT, gaConsentMode, gaAllowedPath, gaProduct, gaMode, gaClick, type GaConsent } from "@/lib/ga4Web";

type GaWindow = Window & { dataLayer?: unknown[]; gtag?: (...args: unknown[]) => void; [key: string]: unknown };
const win = () => window as unknown as GaWindow;
const denied = { analytics_storage: "denied", ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied" };
const granted = { ...denied, analytics_storage: "granted" };
const disableKey = "ga-disable-" + GA_ID;
const transport = googleTagTransport(process.env.NEXT_PUBLIC_GTM_ENABLED);
const readConsent = (): GaConsent => {
  try { const v=localStorage.getItem(GA_CONSENT_KEY); return v==="granted"||v==="denied"?v:null; } catch { return null; }
};
function send(mode: string, ...args: unknown[]) {
  if (transport==="gtm" && args[0]==="event") {
    const item=gtmEvent(String(args[1]),(args[2]??{}) as Record<string,unknown>);
    if(!item) return;
    if(mode==="preview"){console.info("[GTM preview - no network]",item);return;}
    win().dataLayer?.push(item);
    return;
  }
  if (mode === "preview") { console.info("[Google preview - no network]", ...args); return; }
  if(transport==="direct" || args[0]==="consent") win().gtag?.(...args);
}
export function GoogleAnalyticsWeb() {
  const path=usePathname();
  const [mode,setMode]=useState("off");
  const [choice,setChoice]=useState<GaConsent>(null);
  const [ready,setReady]=useState(false);
  const initialized=useRef(false);
  const lastPath=useRef("");
  useEffect(()=>{
    try {
      const allowed=gaAllowedPath(path)&&ehNavegadorComum(path);
      const next=allowed?gaMode(location.hostname,location.protocol,process.env.NEXT_PUBLIC_GA4_PREVIEW==="true"):"off";
      setMode(next);
      const saved=readConsent(); setChoice(saved);
      setReady(true);
      if(next==="off") win()[disableKey]=true;
    } catch { setMode("off"); win()[disableKey]=true; }
  },[path]);
  useEffect(()=>{
    const update=()=>setChoice(readConsent());
    window.addEventListener(GA_CONSENT_EVENT,update);
    return ()=>window.removeEventListener(GA_CONSENT_EVENT,update);
  },[]);
  useEffect(()=>{
    const active=ready&&mode!=="off"&&gaConsentMode(choice)!=="off"&&gaAllowedPath(path)&&ehNavegadorComum(path);
    if(!active){
      win()[disableKey]=true;
      if(initialized.current) send(mode==="preview"?"preview":"live","consent","update",denied);
      lastPath.current="";
      return;
    }
    win()[disableKey]=false;
    if(!initialized.current){
      if(mode==="live"){
        win().dataLayer=win().dataLayer||[];
        // Google tag uses an Arguments object, as in its official bootstrap.
        // eslint-disable-next-line prefer-rest-params
        win().gtag=function(){win().dataLayer!.push(arguments);};
        // Set boolean defaults before GTM initializes its Google destination.
        // The manual page_view below is the only pageview we intend to send.
        if(transport==="gtm") win().gtag?.("set",{send_page_view:false,allow_google_signals:false,allow_ad_personalization_signals:false});
      }
      send(mode,"consent","default",denied);
      send(mode,"consent","update",choice==="granted"?granted:denied);
      send(mode,"js",new Date());
      send(mode,"config",GA_ID,{send_page_view:false,allow_google_signals:false,allow_ad_personalization_signals:false,page_location:location.origin+path,page_referrer:""});
      if(mode==="live"){
        const script=document.createElement("script");
        script.async=true;
        if(transport==="gtm"){
          // Advanced consent mode: limited cookieless measurement before a cookie choice.
          win().dataLayer!.push({"gtm.start":Date.now(),event:"gtm.js"});
          script.src="https://www.googletagmanager.com/gtm.js?id="+GTM_ID;
        }else{
          script.src="https://www.googletagmanager.com/gtag/js?id="+GA_ID;
        }
        document.head.appendChild(script);
      }
      initialized.current=true;
    } else { send(mode,"consent","update",choice==="granted"?granted:denied); }
    if(lastPath.current!==path){
      const previous=lastPath.current;
      let ref="";
      try { if(document.referrer) ref=new URL(document.referrer).origin; } catch {}
      const context={page_location:location.origin+path,page_referrer:previous?location.origin+previous:ref,produto:gaProduct(path)};
      send(mode,"set",context);
      send(mode,"event","page_view",context);
      lastPath.current=path;
      if(path==="/cortes/checkout") send(mode,"event","cortes_checkout_view",context);
    }
    const click=(e:MouseEvent)=>{
      if(readConsent()==="denied"||win()[disableKey]===true||!gaAllowedPath(location.pathname)) return;
      const target=e.target instanceof Element?e.target.closest("a[href]"):null;
      if(!target)return;
      const event=gaClick(target.getAttribute("href")||"",location.origin,path,target.getAttribute("data-cortes-cta")||undefined);
      if(event) send(mode,"event",event.name,{...event.params,page_location:location.origin+path,transport_type:"beacon"});
    };
    document.addEventListener("click",click,true);
    return ()=>{ document.removeEventListener("click",click,true); win()[disableKey]=true; };
  },[mode,choice,path,ready]);
  return null;
}
