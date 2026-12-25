-- O código grava 'criacao_resultado_incerto' desde sempre, mas a regra nunca o aceitou.
ALTER TABLE "RevisaoPagamento" DROP CONSTRAINT "RevisaoPagamento_motivo_check";
ALTER TABLE "RevisaoPagamento" ADD CONSTRAINT "RevisaoPagamento_motivo_check" CHECK (
    "motivo" IN (
        'criacao_valor_divergente',
        'criacao_falha_com_transacao',
        'criacao_resultado_incerto',
        'confirmacao_divergente',
        'confirmacao_status_desconhecido',
        'pago_apos_expiracao',
        'pedido_em_estado_inesperado',
        'pedido_ja_vinculado',
        'ativacao_periodo_em_aberto',
        'ativacao_substituicao_divergente',
        'ativacao_duracao_invalida',
        'ativacao_operacao_invalida',
        'estorno_upgrade',
        'reconciliacao_inconsistente'
    )
);
