import { RecursoNaoEncontrado } from '#shared/entities/erros'
import { ConflitoDeConcorrencia } from '#shared/use-cases/conflito-de-concorrencia'
import type { CaixaDeSaida } from '#shared/use-cases/caixa-de-saida'
import type { UnidadeDeTrabalho } from '#shared/use-cases/unidade-de-trabalho'
import type { Relogio } from '#shared/use-cases/relogio'
import type { RegistroDeFalhas } from '#shared/use-cases/registro-de-falhas'
import { criarMensagem, type ContextoDaSaga } from '#shared/use-cases/mensagem'
import type { Orcamento } from '../entities/orcamento.js'
import type { RepositorioDeOrcamentos } from './ports/repositorio-de-orcamentos.js'
import type { PortalDeCobranca } from './ports/portal-de-cobranca.js'
import type { OrcamentoComCobranca } from './dtos.js'

export interface DecisaoDoCliente {
  orcamentoId: string
  /** Presente quando quem decide é o próprio cliente (portal); ausente no balcão. */
  clienteId?: string
}

const contextoDoOrcamento = (orcamento: Orcamento): ContextoDaSaga => ({
  sagaId: orcamento.sagaId,
  ordemServicoId: orcamento.ordemServicoId,
})

/** Carrega o orçamento visível para quem decide (o cliente só vê os seus). */
export async function carregarVisivel(
  repositorio: RepositorioDeOrcamentos,
  decisao: DecisaoDoCliente
): Promise<Orcamento> {
  const orcamento = await repositorio.buscarPorId(decisao.orcamentoId)
  if (!orcamento || (decisao.clienteId && !orcamento.pertenceA(decisao.clienteId))) {
    throw new RecursoNaoEncontrado('Orçamento', decisao.orcamentoId)
  }
  return orcamento
}

/**
 * O cliente aprova o orçamento: `OrcamentoAprovado` e abertura da cobrança na
 * mesma transação. Em seguida, tenta criar o checkout no Mercado Pago para já
 * devolver o link; se o provedor falhar, a cobrança é retentada em segundo
 * plano e o link chega depois (`CobrancaGerada`).
 */
export class AprovarOrcamento {
  constructor(
    private readonly repositorio: RepositorioDeOrcamentos,
    private readonly cobranca: PortalDeCobranca,
    private readonly caixaDeSaida: CaixaDeSaida,
    private readonly unidadeDeTrabalho: UnidadeDeTrabalho,
    private readonly relogio: Relogio,
    private readonly falhas: RegistroDeFalhas
  ) {}

  async executar(decisao: DecisaoDoCliente): Promise<OrcamentoComCobranca> {
    const orcamento = await this.unidadeDeTrabalho.executar(async () => {
      const atual = await carregarVisivel(this.repositorio, decisao)
      if (atual.aprovar(this.relogio.agora())) {
        await this.repositorio.salvar(atual)
        await this.caixaDeSaida.registrar(
          criarMensagem('OrcamentoAprovado', contextoDoOrcamento(atual), { orcamentoId: atual.id })
        )
      }
      await this.cobranca.abrirCobranca(atual)
      return atual
    })

    try {
      await this.cobranca.gerarCheckout(orcamento.id)
    } catch (erro) {
      // A aprovação já está gravada; o checkout é retentado em segundo plano.
      this.falhas.registrar('checkout não criado na aprovação; será retentado', erro, {
        orcamentoId: orcamento.id,
      })
    }
    return { orcamento, cobranca: await this.cobranca.resumo(orcamento.id) }
  }
}

/** O cliente recusa o orçamento (`OrcamentoRecusado`). */
export class RecusarOrcamento {
  constructor(
    private readonly repositorio: RepositorioDeOrcamentos,
    private readonly caixaDeSaida: CaixaDeSaida,
    private readonly unidadeDeTrabalho: UnidadeDeTrabalho,
    private readonly relogio: Relogio
  ) {}

  async executar(decisao: DecisaoDoCliente & { motivo?: string | null }): Promise<Orcamento> {
    return this.unidadeDeTrabalho.executar(async () => {
      const orcamento = await carregarVisivel(this.repositorio, decisao)
      if (orcamento.recusar(this.relogio.agora(), decisao.motivo)) {
        await this.repositorio.salvar(orcamento)
        await this.caixaDeSaida.registrar(
          criarMensagem('OrcamentoRecusado', contextoDoOrcamento(orcamento), {
            orcamentoId: orcamento.id,
            ...(orcamento.motivo ? { motivo: orcamento.motivo } : {}),
          })
        )
      }
      return orcamento
    })
  }
}

/** Encerra os orçamentos sem decisão no prazo (`OrcamentoExpirado`). */
export class ExpirarOrcamentosVencidos {
  constructor(
    private readonly repositorio: RepositorioDeOrcamentos,
    private readonly caixaDeSaida: CaixaDeSaida,
    private readonly unidadeDeTrabalho: UnidadeDeTrabalho,
    private readonly relogio: Relogio
  ) {}

  async executar(limite = 50): Promise<number> {
    const agora = this.relogio.agora()
    let expirados = 0
    for (const { id } of await this.repositorio.vencidos(agora, limite)) {
      try {
        const expirou = await this.unidadeDeTrabalho.executar(async () => {
          const orcamento = await this.repositorio.buscarPorId(id)
          if (!orcamento?.expirar(agora)) return false
          await this.repositorio.salvar(orcamento)
          await this.caixaDeSaida.registrar(
            criarMensagem('OrcamentoExpirado', contextoDoOrcamento(orcamento), {
              orcamentoId: orcamento.id,
            })
          )
          return true
        })
        if (expirou) expirados++
      } catch (erro) {
        // O cliente decidiu no mesmo instante, ou outra instância já expirou.
        if (!(erro instanceof ConflitoDeConcorrencia)) throw erro
      }
    }
    return expirados
  }
}
