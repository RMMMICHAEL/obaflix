CREATE TABLE "PremiumQuarterCaktoSnapshot" (
  "pedidoId" TEXT PRIMARY KEY,
  "produtoId" TEXT NOT NULL,
  "ofertaId" TEXT NOT NULL,
  "base" INTEGER NOT NULL,
  "total" INTEGER NOT NULL,
  CONSTRAINT "PremiumQuarterCaktoSnapshot_values_check" CHECK ("base" = 2490 AND "total" = 2589),
  CONSTRAINT "PremiumQuarterCaktoSnapshot_order_fk" FOREIGN KEY ("pedidoId") REFERENCES "PedidoPagamento" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Reserved for the gated dedicated Cakto endpoint, not legacy offers/Blackcat.
-- No writes when the existing no-ads plan has not been provisioned.
INSERT INTO "PlanoPreco" ("id", "planoId", "rotulo", "duracaoDias", "precoCentavos", "moeda", "ativo", "ordem", "atualizadoEm")
SELECT 'preco-seja-premium-90d-cakto-v1', "id", '90 dias', 90, 2490, 'BRL', false, 1, CURRENT_TIMESTAMP
FROM "Plano" WHERE "id" = 'seja-premium' AND "ativo" AND NOT "anunciosObrigatorios" AND "cortesNivel" = 'nenhum'
ON CONFLICT ("id") DO NOTHING;

-- Só o servidor acessa; sem política, a API pública do Supabase não enxerga nada.
ALTER TABLE "PremiumQuarterCaktoSnapshot" ENABLE ROW LEVEL SECURITY;
