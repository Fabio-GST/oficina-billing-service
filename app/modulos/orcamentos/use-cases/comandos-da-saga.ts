import { Dinheiro } from '#shared/entities/objetos-de-valor/dinheiro'
import type { CaixaDeSaida } from '#shared/use-cases/caixa-de-saida'
import type { UnidadeDeTrabalho } from '#shared/use-cases/unidade-de-trabalho'
import type { Relogio } from '#shared/use-cases/relogio'
import type { ServicoDeNotificacao } from '#shared/use-cases/servico-de-notificacao'
import { criarMensagem, type ContextoDaSaga, type ItemDeContrato } from '#shared/use-cases/mensagem'
import { Orcamento, type ClienteDoOrcamento } from '../entities/orcamento.js'
import { ItemDoOrcamento } from '../entities/item-do-orcamento.js'
import type { RepositorioDeOrcamentos } from './ports/repositorio-de-orcamentos.js'
import type { PortalDeCobranca } from './ports/portal-de-cobranca.js'

export interface EntradaGerarOrcamento {
  contexto: ContextoDaSaga
  revisao: number
  cliente: ClienteDoOrcamento
  itens: ItemDeContrato[]
}

/**
 * Comando `GerarOrcamento` da Saga: calcula o orçamento da revisão do
 * diagnóstico, responde `OrcamentoGerado` e avisa o cliente. Repetido para a
 * mesma revisão, apenas repete a resposta.
 */
export class GerarOrcamento {
  constructor(
    private readonly repositorio: RepositorioDeOrcamentos,
    private readonly caixaDeSaida: CaixaDeSaida,
    private readonly unidadeDeTrabalho: UnidadeDeTrabalho,
    private readonly relogio: Relogio,
    private readonly notificacao: ServicoDeNotificacao,
    private readonly prazoAprovacaoHoras: number
  ) {}

  async executar(entrada: EntradaGerarOrcamento): Promise<Orcamento> {
    const { contexto } = entrada
    const { orcamento, novo } = await this.unidadeDeTrabalho.executar(async () => {
      const existente = await this.repositorio.buscarPorRevisao(
        contexto.ordemServicoId,
        entrada.revisao
      )
      const atual =
        existente ??
        Orcamento.gerar({
          ordemServicoId: contexto.ordemServicoId,
          sagaId: contexto.sagaId,
          revisao: entrada.revisao,
          cliente: entrada.cliente,
          itens: entrada.itens.map((item) =>
            ItemDoOrcamento.criar({
              tipo: item.tipo,
              referenciaId: item.referenciaId,
              descricao: item.descricao,
              precoUnitario: Dinheiro.deCentavos(item.precoUnitarioCentavos),
              quantidade: item.quantidade,
            })
          ),
          agora: this.relogio.agora(),
          prazoEmHoras: this.prazoAprovacaoHoras,
        })
      if (!existente) await this.repositorio.salvar(atual)
      await this.caixaDeSaida.registrar(
        criarMensagem('OrcamentoGerado', contexto, {
          orcamentoId: atual.id,
          revisao: atual.revisao,
          totalCentavos: atual.total.centavos,
          expiraEm: atual.expiraEm.toISOString(),
        })
      )
      return { orcamento: atual, novo: !existente }
    })

    if (novo) {
      await this.notificacao.notificarCliente(
        `O orçamento da sua Ordem de Serviço está disponível: R$ ${orcamento.total.reais.toFixed(2)}. Aprove até ${orcamento.expiraEm.toISOString()}.`,
        {
          destinatarioNome: orcamento.cliente.nome,
          destinatarioEmail: orcamento.cliente.email,
          orcamentoId: orcamento.id,
          ordemServicoId: orcamento.ordemServicoId,
        }
      )
    }
    return orcamento
  }
}

export interface EntradaCancelarOrcamento {
  contexto: ContextoDaSaga
  orcamentoId: string
  motivo: string
}

/**
 * Comando `CancelarOrcamento` (compensação): invalida o orçamento e a cobrança
 * ainda não paga. Sempre responde `OrcamentoCancelado`, mesmo que não haja o
 * que desfazer, para o orquestrador não ficar esperando.
 */
export class CancelarOrcamento {
  constructor(
    private readonly repositorio: RepositorioDeOrcamentos,
    private readonly cobranca: PortalDeCobranca,
    private readonly caixaDeSaida: CaixaDeSaida,
    private readonly unidadeDeTrabalho: UnidadeDeTrabalho,
    private readonly relogio: Relogio
  ) {}

  async executar(entrada: EntradaCancelarOrcamento): Promise<void> {
    await this.unidadeDeTrabalho.executar(async () => {
      const orcamento = await this.repositorio.buscarPorId(entrada.orcamentoId)
      if (orcamento?.cancelar(this.relogio.agora(), entrada.motivo)) {
        await this.repositorio.salvar(orcamento)
      }
      if (orcamento) await this.cobranca.cancelarCobrancaPendente(orcamento.id, entrada.motivo)
      await this.caixaDeSaida.registrar(
        criarMensagem('OrcamentoCancelado', entrada.contexto, {
          orcamentoId: entrada.orcamentoId,
        })
      )
    })
  }
}
