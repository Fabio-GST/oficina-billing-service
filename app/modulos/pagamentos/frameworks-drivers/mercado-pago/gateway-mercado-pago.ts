import {
  FalhaNoGatewayDePagamentos,
  type CobrancaCriada,
  type GatewayDePagamentos,
  type NovaCobranca,
  type PagamentoExterno,
  type SituacaoDoPagamento,
} from '../../use-cases/ports/gateway-de-pagamentos.js'

export interface ConfiguracaoMercadoPago {
  accessToken: string
  /** Endereço público do serviço, para o webhook (`notification_url`). */
  urlPublica: string
  baseUrl?: string
  timeoutMs?: number
  fetch?: typeof globalThis.fetch
}

/** Status do pagamento no Mercado Pago → situação no domínio. */
const SITUACOES: Record<string, SituacaoDoPagamento> = {
  approved: 'APROVADO',
  authorized: 'PENDENTE',
  pending: 'PENDENTE',
  in_process: 'PENDENTE',
  in_mediation: 'PENDENTE',
  rejected: 'RECUSADO',
  cancelled: 'RECUSADO',
  refunded: 'DEVOLVIDO',
  charged_back: 'DEVOLVIDO',
}

/**
 * Gateway de pagamentos sobre a API REST do Mercado Pago (Checkout Pro), com
 * credenciais de teste em todos os ambientes do projeto (ADR 0011).
 *
 * - Cobrança: preferência com o valor total, `external_reference` = id do nosso
 *   pagamento e validade igual ao prazo de pagamento.
 * - Consulta: `GET /v1/payments/{id}` (o webhook só informa o id).
 * - Estorno integral: `POST /v1/payments/{id}/refunds` com `X-Idempotency-Key`.
 *
 * Respostas 4xx (exceto 408 e 429) são recusas definitivas; rede, tempo
 * esgotado e 5xx são transitórias e podem ser retentadas.
 */
export class GatewayMercadoPago implements GatewayDePagamentos {
  private readonly baseUrl: string
  private readonly timeoutMs: number
  private readonly fetch: typeof globalThis.fetch

  constructor(private readonly configuracao: ConfiguracaoMercadoPago) {
    this.baseUrl = configuracao.baseUrl ?? 'https://api.mercadopago.com'
    this.timeoutMs = configuracao.timeoutMs ?? 10_000
    this.fetch = configuracao.fetch ?? globalThis.fetch
  }

  async criarCobranca(cobranca: NovaCobranca): Promise<CobrancaCriada> {
    const resposta = await this.chamar('POST', '/checkout/preferences', {
      chaveDeIdempotencia: `preferencia-${cobranca.pagamentoId}`,
      corpo: {
        items: [
          {
            id: cobranca.pagamentoId,
            title: cobranca.descricao,
            quantity: 1,
            unit_price: cobranca.valorCentavos / 100,
            currency_id: 'BRL',
          },
        ],
        payer: { name: cobranca.pagador.nome },
        external_reference: cobranca.pagamentoId,
        notification_url: `${this.configuracao.urlPublica}/billing/webhooks/mercado-pago`,
        expires: true,
        expiration_date_to: cobranca.expiraEm.toISOString(),
      },
    })
    if (typeof resposta.id !== 'string' || typeof resposta.init_point !== 'string') {
      throw new FalhaNoGatewayDePagamentos('Resposta do Mercado Pago sem preferência.', false)
    }
    return { preferenciaId: resposta.id, link: resposta.init_point }
  }

  async consultarPagamento(idExterno: string): Promise<PagamentoExterno> {
    const resposta = await this.chamar('GET', `/v1/payments/${encodeURIComponent(idExterno)}`)
    return {
      idExterno: String(resposta.id),
      pagamentoId:
        typeof resposta.external_reference === 'string' ? resposta.external_reference : null,
      situacao: SITUACOES[String(resposta.status)] ?? 'PENDENTE',
      valorCentavos: Math.round(Number(resposta.transaction_amount) * 100),
    }
  }

  async estornar(entrada: { idExterno: string; chaveDeIdempotencia: string }) {
    const resposta = await this.chamar(
      'POST',
      `/v1/payments/${encodeURIComponent(entrada.idExterno)}/refunds`,
      { chaveDeIdempotencia: entrada.chaveDeIdempotencia, corpo: {} }
    )
    return { idEstorno: String(resposta.id) }
  }

  private async chamar(
    metodo: 'GET' | 'POST',
    caminho: string,
    opcoes: { corpo?: unknown; chaveDeIdempotencia?: string } = {}
  ): Promise<Record<string, any>> {
    const cabecalhos: Record<string, string> = {
      Authorization: `Bearer ${this.configuracao.accessToken}`,
      Accept: 'application/json',
    }
    if (opcoes.corpo !== undefined) cabecalhos['Content-Type'] = 'application/json'
    if (opcoes.chaveDeIdempotencia) cabecalhos['X-Idempotency-Key'] = opcoes.chaveDeIdempotencia

    let resposta: Response
    try {
      resposta = await this.fetch(`${this.baseUrl}${caminho}`, {
        method: metodo,
        headers: cabecalhos,
        body: opcoes.corpo === undefined ? undefined : JSON.stringify(opcoes.corpo),
        signal: AbortSignal.timeout(this.timeoutMs),
      })
    } catch (erro) {
      throw new FalhaNoGatewayDePagamentos(
        `Mercado Pago inacessível (${metodo} ${caminho}): ${(erro as Error).message}`,
        false
      )
    }

    const texto = await resposta.text()
    if (!resposta.ok) {
      const transitoria = resposta.status >= 500 || [408, 429].includes(resposta.status)
      throw new FalhaNoGatewayDePagamentos(
        `Mercado Pago respondeu ${resposta.status} em ${metodo} ${caminho}: ${texto.slice(0, 300)}`,
        !transitoria
      )
    }
    try {
      return JSON.parse(texto)
    } catch {
      throw new FalhaNoGatewayDePagamentos(
        `Resposta inválida do Mercado Pago em ${caminho}.`,
        false
      )
    }
  }
}
