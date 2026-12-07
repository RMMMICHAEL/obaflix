import assert from "node:assert/strict";
import { test } from "node:test";
import { canalAquisicao, linkPlayAquisicao } from "../aquisicaoWeb";

test("Android no navegador e Windows recebem convites distintos", () => {
  assert.equal(canalAquisicao("Android 14; Mobile", true, 390), "android");
  assert.equal(canalAquisicao("Windows NT 10.0; Win64", true, 1366), "desktop");
  assert.equal(canalAquisicao("Windows NT 10.0; Win64", true, 700), null);
});
test("não oferece instalação a apps, TV ou iPhone", () => {
  for (const ua of ["Android Mobile ObaflixPlay/1.0", "Android ObaflixApp/2", "Windows NT ObaflixDesktop/1", "Android TV", "iPhone Mobile"]) {
    assert.equal(canalAquisicao(ua, true, 390), null, ua);
  }
  assert.equal(canalAquisicao("Android Mobile", false, 390), null);
  assert.equal(canalAquisicao("Windows NT", false, 1366), null);
});
test("Google Play mantém pacote e atribuição sem dados pessoais", () => {
  const u = new URL(linkPlayAquisicao("https://play.google.com/store/apps/details?id=com.obaflix", "filme"));
  assert.equal(u.searchParams.get("id"), "com.obaflix");
  const ref = new URLSearchParams(u.searchParams.get("referrer") || "");
  assert.equal(ref.get("utm_source"), "obaflix_site");
  assert.equal(ref.get("utm_content"), "filme");
  assert.equal(ref.get("utm_campaign"), "aquisicao_android");
});
