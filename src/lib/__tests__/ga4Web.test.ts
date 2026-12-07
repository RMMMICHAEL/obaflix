import assert from "node:assert/strict";
import { test } from "node:test";
import { gaConsentMode, gaAllowedPath, gaClick, gaMode, gaProduct } from "../ga4Web";
const origin="https://obaflix.vercel.app";
test("GA4 limitado a dominio oficial e preview sem rede",()=>{
 assert.equal(gaMode("obaflix.vercel.app","https:",false),"live");
 assert.equal(gaMode("localhost","http:",true),"preview");
 assert.equal(gaMode("localhost","http:",false),"off");
 assert.equal(gaMode("obaflix.vercel.app.evil.example","https:",false),"off");
});
test("somente rotas publicas; exclui dados sensiveis",()=>{
 for(const p of ["/","/filme/teste--id","/serie/teste--id","/cortes","/cortes/checkout"])assert.equal(gaAllowedPath(p),true,p);
 for(const p of ["/login","/admin","/conta","/api/test","/ativar/token","/assistir/1"])assert.equal(gaAllowedPath(p),false,p);
 assert.equal(gaProduct("/cortes/checkout"),"cortes");
});
test("eventos de funil sem parametros pessoais",()=>{
 assert.equal(gaClick("https://play.google.com/store/apps/details?id=com.obaflix",origin,"/")?.name,"play_store_click");
 assert.equal(gaClick("https://evil.example/store/apps/details?id=com.obaflix",origin,"/"),null);
 assert.equal(gaClick("/cortes",origin,"/filmes")?.name,"cortes_click");
 assert.deepEqual(gaClick("/cortes/checkout?planoId=cortes-pro&email=teste@example.com",origin,"/cortes"),{name:"cortes_checkout_click",params:{produto:"cortes",plano:"cortes-pro"}});
});

test("cookie choice: limited automatically, full only after acceptance, refusal stops measurement",()=>{
 assert.equal(gaConsentMode(null),"limited");
 assert.equal(gaConsentMode("granted"),"full");
 assert.equal(gaConsentMode("denied"),"off");
});
