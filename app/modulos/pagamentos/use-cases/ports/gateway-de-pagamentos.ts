/** Dados para criar o checkout de uma cobrança. */
export interface NovaCobranca {
  pagamentoId: string
  descricao: string
  valorCentavos: number
  expiraEm: Date
  pagador: { nome: string; email: string | null }
}

export interface CobrancaCriada {
  preferenciaId: string
  link: string
}

/** Situação de um pagamento no provedor, já traduzida para o domínio. */
export type SituacaoDoPagamento = 'APROVADO' | 'RECUSADO' | 'PENDENTE' | 'DEVOLVIDO'

export interface PagamentoExterno {
  idExterno: string
  /** Nosso id do pagamento (referência externa da cobrança), se houver. */
  pagamentoId: string | null
  situacao: SituacaoDoPagamento
  valorCentavos: number
}

/**
 * Provedor de pagamentos (Mercado Pago). Todas as operações que movem dinheiro
 * levam chave de idempotência: repetir a chamada não repete o efeito.
 */
export interface GatewayDePagamentos {
  criarCobranca(cobranca: NovaCobranca): Promise<CobrancaCriada>
  consultarPagamento(idExterno: string): Promise<PagamentoExterno>
  /** Estorno integral. */
  estornar(entrada: { idExterno: string; chaveDeIdempotencia: string }): Promise<{
    idEstorno: string
  }>
}

/**
 * Falha do provedor. `definitiva` indica que repetir não adianta (recusa da
 * operação); as demais (rede, indisponibilidade) são retentadas.
 */
export class FalhaNoGatewayDePagamentos extends Error {
  constructor(
    mensagem: string,
    readonly definitiva: boolean
  ) {
    super(mensagem)
    this.name = 'FalhaNoGatewayDePagamentos'
  }
}
