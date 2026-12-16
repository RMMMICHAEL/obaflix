-- Proposed additive migration. Do not apply until staging validation.
DO $$
BEGIN
    ALTER TABLE "PedidoPagamento" DROP CONSTRAINT IF EXISTS "PedidoPagamento_provedor_check";
    ALTER TABLE "EventoPagamento" DROP CONSTRAINT IF EXISTS "EventoPagamento_provedor_check";
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = '_ObaflixAmbiente') THEN
        ALTER TABLE "PedidoPagamento" ADD CONSTRAINT "PedidoPagamento_provedor_check" CHECK ("provedor" IN ('blackcat', 'cakto', 'simulado', 'google_play'));
        ALTER TABLE "EventoPagamento" ADD CONSTRAINT "EventoPagamento_provedor_check" CHECK ("provedor" IN ('blackcat', 'cakto', 'simulado', 'google_play'));
    ELSE
        ALTER TABLE "PedidoPagamento" ADD CONSTRAINT "PedidoPagamento_provedor_check" CHECK ("provedor" IN ('blackcat', 'cakto', 'google_play'));
        ALTER TABLE "EventoPagamento" ADD CONSTRAINT "EventoPagamento_provedor_check" CHECK ("provedor" IN ('blackcat', 'cakto', 'google_play'));
    END IF;
END $$;
