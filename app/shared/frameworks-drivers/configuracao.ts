/** Parâmetros de negócio lidos do ambiente, com os valores padrão do ADR 0011. */
export async function parametrosDoBilling() {
  const { default: env } = await import('#start/env')
  return {
    prazoAprovacaoHoras: env.get('PRAZO_APROVACAO_HORAS') ?? 168,
    prazoPagamentoHoras: env.get('PRAZO_PAGAMENTO_HORAS') ?? 24,
    tentativasDePagamento: env.get('TENTATIVAS_DE_PAGAMENTO') ?? 3,
    urlPublica: (env.get('URL_PUBLICA') ?? `http://localhost:${env.get('PORT')}`).replace(
      /\/$/,
      ''
    ),
    mercadoPagoAccessToken: env.get('MERCADO_PAGO_ACCESS_TOKEN') || null,
    mercadoPagoWebhookSegredo: env.get('MERCADO_PAGO_WEBHOOK_SEGREDO') || undefined,
    simulacaoSegredo: env.get('SIMULACAO_DE_PAGAMENTO_SEGREDO') || null,
  }
}
