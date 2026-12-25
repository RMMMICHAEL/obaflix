BEGIN;

ALTER TABLE "PremiumQuarterCaktoSnapshot"
  DROP CONSTRAINT "PremiumQuarterCaktoSnapshot_values_check",
  ADD CONSTRAINT "PremiumQuarterCaktoSnapshot_values_check" CHECK (
    ("base" = 2490 AND "total" = 2589)
    OR ("base" = 5990 AND "ofertaId" = '468hkd5' AND "total" >= 5990)
    OR ("base" = 990 AND "produtoId" = '9c4982f0-775e-4871-ac57-640bcc0edb41' AND "ofertaId" = 'zj69c7g' AND "total" >= 990)
  );

INSERT INTO "PlanoPreco" ("id", "planoId", "rotulo", "duracaoDias", "precoCentavos", "moeda", "ativo", "ordem", "atualizadoEm")
SELECT 'preco-seja-premium-30d-cakto-v1', "id", '30 dias', 30, 990, 'BRL', false, 0, CURRENT_TIMESTAMP
FROM "Plano" WHERE "id" = 'seja-premium' AND "ativo" AND NOT "anunciosObrigatorios" AND "cortesNivel" = 'nenhum'
ON CONFLICT ("id") DO NOTHING;

COMMIT;
