/** Regras de cobrança configuráveis por ambiente. */
export interface ParametrosDeCobranca {
  prazoPagamentoHoras: number
  /** Tentativas recusadas no checkout antes de encerrar a cobrança. */
  tentativasDePagamento: number
}
