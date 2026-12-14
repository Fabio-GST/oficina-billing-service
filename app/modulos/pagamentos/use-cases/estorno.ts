import type { CaixaDeSaida } from '#shared/use-cases/caixa-de-saida'
import type { UnidadeDeTrabalho } from '#shared/use-cases/unidade-de-trabalho'
import type { Relogio } from '#shared/use-cases/relogio'
import { criarMensagem, type ContextoDaSaga } from '#shared/use-cases/mensagem'
import { StatusPagamento, type Pagamento } from '../entities/pagamento.js'
import type { RepositorioDePagamentos } from './ports/repositorio-de-pagamentos.js'
import {
  FalhaNoGatewayDePagamentos,
  type GatewayDePagamentos,
} from './ports/gateway-de-pagamentos.js'

export interface EntradaEstornarPagamento {
  contexto: ContextoDaSaga
  pagamentoId: string
  motivo: string
}

/**
 * Comando `EstornarPagamento` (compensação da Saga, ADR 0011).
 *
 * - Pagamento confirmado: estorno integral no Mercado Pago, com chave de
 *   idempotência por pagamento, e `PagamentoEstornado`. Se o provedor recusar
 *   o estorno, `EstornoFalhou` (exige ação manual); falha transitória é
 *   propagada para a fila tentar de novo.
 * - Cobrança ainda não paga: deixa de valer, e a resposta é `PagamentoEstornado`
 *   com valor zero (não havia o que devolver).
 * - Repetido: repete a resposta já dada, sem novo estorno.
 */
export class EstornarPagamento {
  constructor(
    private readonly repositorio: RepositorioDePagamentos,
    private readonly gateway: GatewayDePagamentos,
    private readonly caixaDeSaida: CaixaDeSaida,
    private readonly unidadeDeTrabalho: UnidadeDeTrabalho,
    private readonly relogio: Relogio
  ) {}

  async executar(entrada: EntradaEstornarPagamento): Promise<void> {
    await this.unidadeDeTrabalho.executar(async () => {
      const pagamento = await this.repositorio.buscarPorId(entrada.pagamentoId)
      if (!pagamento) return this.estornado(entrada, 0)

      if (pagamento.status === StatusPagamento.CONFIRMADO) {
        await this.estornarNoProvedor(entrada, pagamento)
        return
      }
      if (pagamento.status === StatusPagamento.ESTORNADO) {
        return this.estornado(entrada, pagamento.valor.centavos)
      }
      if (pagamento.status === StatusPagamento.ESTORNO_FALHOU) {
        return this.falhou(entrada, pagamento.motivo ?? 'Estorno recusado pelo provedor.')
      }
      if (pagamento.cancelar(entrada.motivo)) await this.repositorio.salvar(pagamento)
      return this.estornado(entrada, 0)
    })
  }

  private async estornarNoProvedor(entrada: EntradaEstornarPagamento, pagamento: Pagamento) {
    const agora = this.relogio.agora()
    // Orçamento isento: confirmado sem passar pelo Mercado Pago.
    if (!pagamento.idExterno) {
      pagamento.registrarEstorno('ISENTO', agora)
      await this.repositorio.salvar(pagamento)
      return this.estornado(entrada, pagamento.valor.centavos)
    }

    try {
      const { idEstorno } = await this.gateway.estornar({
        idExterno: pagamento.idExterno,
        chaveDeIdempotencia: `estorno-${pagamento.id}`,
      })
      pagamento.registrarEstorno(idEstorno, agora)
      await this.repositorio.salvar(pagamento)
      return this.estornado(entrada, pagamento.valor.centavos)
    } catch (erro) {
      if (!(erro instanceof FalhaNoGatewayDePagamentos) || !erro.definitiva) throw erro
      pagamento.registrarFalhaNoEstorno(erro.message)
      await this.repositorio.salvar(pagamento)
      return this.falhou(entrada, erro.message)
    }
  }

  private estornado(entrada: EntradaEstornarPagamento, valorCentavos: number) {
    return this.caixaDeSaida.registrar(
      criarMensagem('PagamentoEstornado', entrada.contexto, {
        pagamentoId: entrada.pagamentoId,
        valorCentavos,
      })
    )
  }

  private falhou(entrada: EntradaEstornarPagamento, motivo: string) {
    return this.caixaDeSaida.registrar(
      criarMensagem('EstornoFalhou', entrada.contexto, {
        pagamentoId: entrada.pagamentoId,
        motivo: motivo.slice(0, 500),
      })
    )
  }
}
