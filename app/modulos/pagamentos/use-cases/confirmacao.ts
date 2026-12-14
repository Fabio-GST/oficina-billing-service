import { Dinheiro } from '#shared/entities/objetos-de-valor/dinheiro'
import type { CaixaDeSaida } from '#shared/use-cases/caixa-de-saida'
import type { UnidadeDeTrabalho } from '#shared/use-cases/unidade-de-trabalho'
import type { Relogio } from '#shared/use-cases/relogio'
import type { ServicoDeNotificacao } from '#shared/use-cases/servico-de-notificacao'
import { criarMensagem } from '#shared/use-cases/mensagem'
import type { RepositorioDePagamentos } from './ports/repositorio-de-pagamentos.js'
import type { GatewayDePagamentos, SituacaoDoPagamento } from './ports/gateway-de-pagamentos.js'
import type { ParametrosDeCobranca } from './parametros.js'
import { contextoDoPagamento } from './contexto.js'

export interface SituacaoInformada {
  pagamentoId: string
  idExterno: string
  situacao: SituacaoDoPagamento
  valorCentavos: number
}

/** O que a notificação causou, para log e para a resposta da simulação. */
export type EfeitoDaNotificacao =
  | 'confirmado'
  | 'repetido'
  | 'estornado-por-chegar-tarde'
  | 'tentativa-recusada'
  | 'recusado'
  | 'sem-efeito'
  | 'pagamento-desconhecido'

/**
 * Aplica ao pagamento a situação informada pelo Mercado Pago:
 *
 * - aprovado → `PagamentoConfirmado` (repetições não publicam de novo);
 * - aprovado depois que a cobrança deixou de valer → devolvido ao cliente na
 *   hora, sem mensagem à Saga, que já seguiu outro caminho;
 * - recusado → conta a tentativa; ao esgotar, `PagamentoRecusado`;
 * - pendente ou devolvido → nada a fazer.
 */
export class AplicarSituacaoDoPagamento {
  constructor(
    private readonly repositorio: RepositorioDePagamentos,
    private readonly gateway: GatewayDePagamentos,
    private readonly caixaDeSaida: CaixaDeSaida,
    private readonly unidadeDeTrabalho: UnidadeDeTrabalho,
    private readonly relogio: Relogio,
    private readonly notificacao: ServicoDeNotificacao,
    private readonly parametros: ParametrosDeCobranca
  ) {}

  async executar(informada: SituacaoInformada): Promise<EfeitoDaNotificacao> {
    if (!(await this.repositorio.buscarPorId(informada.pagamentoId))) {
      return 'pagamento-desconhecido'
    }
    if (informada.situacao === 'APROVADO') return this.aprovado(informada)
    if (informada.situacao === 'RECUSADO') return this.recusado(informada)
    return 'sem-efeito'
  }

  private async aprovado(informada: SituacaoInformada): Promise<EfeitoDaNotificacao> {
    const agora = this.relogio.agora()
    const resultado = await this.unidadeDeTrabalho.executar(async () => {
      const pagamento = (await this.repositorio.buscarPorId(informada.pagamentoId))!
      const confirmacao = pagamento.confirmar({
        idExterno: informada.idExterno,
        valor: Dinheiro.deCentavos(informada.valorCentavos),
        agora,
      })
      if (confirmacao === 'confirmado') {
        await this.repositorio.salvar(pagamento)
        await this.caixaDeSaida.registrar(
          criarMensagem('PagamentoConfirmado', contextoDoPagamento(pagamento), {
            pagamentoId: pagamento.id,
            valorCentavos: pagamento.valor.centavos,
            idExterno: informada.idExterno,
          })
        )
      }
      return { confirmacao, pagamento }
    })

    if (resultado.confirmacao === 'confirmado') {
      const { pagamento } = resultado
      await this.notificacao.notificarCliente(
        `Pagamento confirmado. Nota Fiscal ${pagamento.notaFiscalNumero}.`,
        {
          destinatarioNome: pagamento.pagador.nome,
          destinatarioEmail: pagamento.pagador.email,
          pagamentoId: pagamento.id,
          ordemServicoId: pagamento.ordemServicoId,
        }
      )
      return 'confirmado'
    }
    if (resultado.confirmacao === 'repetido') return 'repetido'

    // Pago quando a cobrança já não valia: devolve o dinheiro ao cliente.
    const { idEstorno } = await this.gateway.estornar({
      idExterno: informada.idExterno,
      chaveDeIdempotencia: `estorno-tardio-${informada.idExterno}`,
    })
    await this.unidadeDeTrabalho.executar(async () => {
      const pagamento = (await this.repositorio.buscarPorId(informada.pagamentoId))!
      pagamento.registrarEstornoAutomatico(informada.idExterno, idEstorno, agora)
      await this.repositorio.salvar(pagamento)
    })
    return 'estornado-por-chegar-tarde'
  }

  private async recusado(informada: SituacaoInformada): Promise<EfeitoDaNotificacao> {
    return this.unidadeDeTrabalho.executar(async () => {
      const pagamento = (await this.repositorio.buscarPorId(informada.pagamentoId))!
      if (!pagamento.pendente) return 'sem-efeito'
      const encerrou = pagamento.registrarTentativaRecusada(
        informada.idExterno,
        this.parametros.tentativasDePagamento
      )
      await this.repositorio.salvar(pagamento)
      if (!encerrou) return 'tentativa-recusada'
      await this.caixaDeSaida.registrar(
        criarMensagem('PagamentoRecusado', contextoDoPagamento(pagamento), {
          pagamentoId: pagamento.id,
          motivo: 'RECUSADO',
        })
      )
      return 'recusado'
    })
  }
}

/**
 * Notificação (webhook) do Mercado Pago: o corpo só diz qual pagamento mudou;
 * a situação é sempre consultada na API do provedor, nunca lida do corpo.
 */
export class ProcessarNotificacaoDePagamento {
  constructor(
    private readonly gateway: GatewayDePagamentos,
    private readonly aplicar: AplicarSituacaoDoPagamento
  ) {}

  async executar(idExterno: string): Promise<EfeitoDaNotificacao> {
    const externo = await this.gateway.consultarPagamento(idExterno)
    if (!externo.pagamentoId) return 'pagamento-desconhecido'
    return this.aplicar.executar({
      pagamentoId: externo.pagamentoId,
      idExterno: externo.idExterno,
      situacao: externo.situacao,
      valorCentavos: externo.valorCentavos,
    })
  }
}
