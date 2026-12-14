import { randomUUID } from 'node:crypto'
import {
  FalhaNoGatewayDePagamentos,
  type CobrancaCriada,
  type GatewayDePagamentos,
  type NovaCobranca,
  type PagamentoExterno,
} from '../../use-cases/ports/gateway-de-pagamentos.js'

/** Prefixo dos ids externos criados pela simulação de webhook. */
export const PREFIXO_SIMULADO = 'SIMULADO-'

/**
 * Gateway sem Mercado Pago, para desenvolvimento local e testes. A cobrança
 * aponta para uma página do próprio serviço e os pagamentos são informados
 * pela rota de simulação de webhook.
 */
export class GatewaySimulado implements GatewayDePagamentos {
  readonly cobrancas: NovaCobranca[] = []
  readonly estornos: string[] = []
  /** Faz a próxima chamada falhar (testes de indisponibilidade). */
  proximaFalha: FalhaNoGatewayDePagamentos | null = null

  constructor(private readonly urlPublica: string) {}

  async criarCobranca(cobranca: NovaCobranca): Promise<CobrancaCriada> {
    this.falharSePedido()
    this.cobrancas.push(cobranca)
    return {
      preferenciaId: `${PREFIXO_SIMULADO}PREFERENCIA-${cobranca.pagamentoId}`,
      link: `${this.urlPublica}/billing/payments/${cobranca.pagamentoId}/checkout`,
    }
  }

  async consultarPagamento(idExterno: string): Promise<PagamentoExterno> {
    this.falharSePedido()
    throw new FalhaNoGatewayDePagamentos(`Pagamento ${idExterno} inexistente na simulação.`, true)
  }

  async estornar(entrada: { idExterno: string }) {
    this.falharSePedido()
    this.estornos.push(entrada.idExterno)
    return { idEstorno: `${PREFIXO_SIMULADO}ESTORNO-${randomUUID()}` }
  }

  private falharSePedido() {
    const falha = this.proximaFalha
    if (falha) {
      this.proximaFalha = null
      throw falha
    }
  }
}

/**
 * Envolve o gateway real para que pagamentos criados pela simulação de
 * webhook (homologação) sejam estornados localmente: eles não existem no
 * Mercado Pago.
 */
export class GatewayComSimulacao implements GatewayDePagamentos {
  constructor(
    private readonly real: GatewayDePagamentos,
    private readonly simulado: GatewayDePagamentos
  ) {}

  criarCobranca(cobranca: NovaCobranca) {
    return this.real.criarCobranca(cobranca)
  }

  consultarPagamento(idExterno: string) {
    return this.real.consultarPagamento(idExterno)
  }

  estornar(entrada: { idExterno: string; chaveDeIdempotencia: string }) {
    return entrada.idExterno.startsWith(PREFIXO_SIMULADO)
      ? this.simulado.estornar(entrada)
      : this.real.estornar(entrada)
  }
}
