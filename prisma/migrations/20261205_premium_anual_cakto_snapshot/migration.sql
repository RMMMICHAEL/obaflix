ALTER TABLE "PremiumQuarterCaktoSnapshot"
  DROP CONSTRAINT "PremiumQuarterCaktoSnapshot_values_check",
  ADD CONSTRAINT "PremiumQuarterCaktoSnapshot_values_check" CHECK (
    ("base" = 2490 AND "total" = 2589)
    OR ("base" = 5990 AND "ofertaId" = '468hkd5' AND "total" >= 5990)
  );

INSERT INTO "PlanoPreco" ("id", "planoId", "rotulo", "duracaoMeses", "precoCentavos", "moeda", "ativo", "ordem", "atualizadoEm")
SELECT 'preco-seja-premium-12m-cakto-v1', "id", '12 meses', 12, 5990, 'BRL', false, 2, CURRENT_TIMESTAMP
FROM "Plano" WHERE "id" = 'seja-premium' AND "ativo" AND NOT "anunciosObrigatorios" AND "cortesNivel" = 'nenhum'
ON CONFLICT ("id") DO NOTHING;
