import type { Orcamento } from '../../entities/orcamento.js'

/** Visão da cobrança de um orçamento, para o cliente saber como pagar. */
export interface ResumoDaCobranca {
  pagamentoId: string
  status: string
  valorCentavos: number
  linkDePagamento: string | null
  expiraEm: Date
  notaFiscalNumero: string | null
}

/**
 * Porta para o contexto de pagamentos (ACL). O orçamento aprovado abre uma
 * cobrança; o orçamento cancelado invalida a cobrança ainda não paga.
 */
export interface PortalDeCobranca {
  /** Dentro da transação da aprovação. */
  abrirCobranca(orcamento: Orcamento): Promise<void>
  /** Cria o checkout no provedor; falha sem afetar a aprovação já gravada. */
  gerarCheckout(orcamentoId: string): Promise<void>
  cancelarCobrancaPendente(orcamentoId: string, motivo: string): Promise<void>
  resumo(orcamentoId: string): Promise<ResumoDaCobranca | null>
}
