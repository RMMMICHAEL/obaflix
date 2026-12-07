import assert from "node:assert/strict";
import { test } from "node:test";
import { googleTagTransport,gtmEvent,GTM_ID } from "../ga4Web";
test("one transport only; safe default until verified",()=>{
 assert.equal(GTM_ID,"GTM-PPT2XDMB");
 assert.equal(googleTagTransport(),"direct");
 assert.equal(googleTagTransport("false"),"direct");
 assert.equal(googleTagTransport("true"),"gtm");
});
test("GTM event allowlist and field isolation",()=>{
 assert.equal(gtmEvent("purchase",{}),null);
 const e=gtmEvent("play_store_click",{produto:"obaflix",posicao:"filme",email:"test@example.com"});
 assert.deepEqual(e,{event:"obaflix_play_store_click",ga_event_name:"play_store_click",produto:"obaflix",posicao:"filme",plano:null,page_location:null,page_referrer:null});
});
