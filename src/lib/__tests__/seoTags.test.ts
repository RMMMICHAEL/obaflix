import assert from "node:assert/strict";
import { test } from "node:test";
import { HOME_TAGS,tagsFicha,tagsCategoria,tagsGenero } from "../seoTags";
test("marca e dispositivo",()=>{assert.ok(HOME_TAGS.includes("Obaflix Google Play"));});
test("fichas usam título real, original, ano e tipo",()=>{
 assert.deepEqual(tagsFicha("filme","Exemplo","Example",2026).slice(0,4),["Obaflix","Exemplo","Example","Exemplo 2026"]);
 assert.equal(tagsFicha("anime","Exemplo","exemplo").filter(x=>x.toLowerCase()==="exemplo").length,1);
 assert.ok(tagsFicha("anime","Exemplo").includes("anime Exemplo"));
 assert.ok(tagsFicha("desenho","Exemplo").includes("desenho Exemplo"));
});
test("categoria e gênero específicos",()=>{
 assert.ok(tagsCategoria("/series").includes("episódios"));
 assert.ok(tagsGenero("Terror").includes("filmes de Terror"));
 assert.ok(!tagsCategoria("/series").includes("filmes"));
});
