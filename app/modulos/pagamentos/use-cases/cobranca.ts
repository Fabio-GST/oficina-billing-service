import { Dinheiro } from '#shared/entities/objetos-de-valor/dinheiro'
import { ConflitoDeConcorrencia } from '#shared/use-cases/conflito-de-concorrencia'
import type { CaixaDeSaida } from '#shared/use-cases/caixa-de-saida'
import type { UnidadeDeTrabalho } from '#shared/use-cases/unidade-de-trabalho'
import type { Relogio } from '#shared/use-cases/relogio'
import type { ServicoDeNotificacao } from '#shared/use-cases/servico-de-notificacao'
import { criarMensagem } from '#shared/use-cases/mensagem'
import { Pagamento, StatusPagamento } from '../entities/pagamento.js'
import type { RepositorioDePagamentos } from './ports/repositorio-de-pagamentos.js'
import type { GatewayDePagamentos } from './ports/gateway-de-pagamentos.js'
import type { ParametrosDeCobranca } from './parametros.js'
import { contextoDoPagamento } from './contexto.js'

export interface EntradaAbrirCobranca {
  orcamentoId: string
  ordemServicoId: string
  sagaId: string
  valorCentavos: number
  descricao: string
  pagador: { nome: string; email: string | null }
}

/**
 * Abre a cobrança de um orçamento aprovado. Roda dentro da transação da
 * aprovação (chamado pelo módulo de orçamentos via ACL); a criação do checkout
 * no Mercado Pago acontece depois, em {@link GerarCobranca}, para que a
 * aprovação não dependa da disponibilidade do provedor.
 *
 * Orçamento sem valor é quitado na hora e responde `PagamentoConfirmado`.
 */
export class AbrirCobranca {
  constructor(
    private readonly repositorio: RepositorioDePagamentos,
    private readonly caixaDeSaida: CaixaDeSaida,
    private readonly relogio: Relogio,
    private readonly parametros: ParametrosDeCobranca
  ) {}

  async executar(entrada: EntradaAbrirCobranca): Promise<Pagamento> {
    const existente = await this.repositorio.buscarPorOrcamento(entrada.orcamentoId)
    if (existente) return existente

    const pagamento = Pagamento.abrir({
      ...entrada,
      valor: Dinheiro.deCentavos(entrada.valorCentavos),
      agora: this.relogio.agora(),
      prazoEmHoras: this.parametros.prazoPagamentoHoras,
    })
    await this.repositorio.salvar(pagamento)
    if (pagamento.status === StatusPagamento.CONFIRMADO) {
      await this.caixaDeSaida.registrar(
        criarMensagem('PagamentoConfirmado', contextoDoPagamento(pagamento), {
          pagamentoId: pagamento.id,
          valorCentavos: 0,
          idExterno: 'ISENTO',
        })
      )
    }
    return pagamento
  }
}

/**
 * Cria o checkout no Mercado Pago e envia o link ao cliente (`CobrancaGerada`).
 * A chamada ao provedor fica fora da transação; se outra instância registrar
 * a cobrança antes, esta desiste sem erro.
 */
export class GerarCobranca {
  constructor(
    private readonly repositorio: RepositorioDePagamentos,
    private readonly gateway: GatewayDePagamentos,
    private readonly caixaDeSaida: CaixaDeSaida,
    private readonly unidadeDeTrabalho: UnidadeDeTrabalho,
    private readonly notificacao: ServicoDeNotificacao
  ) {}

  async executar(pagamentoId: string): Promise<boolean> {
    const lido = await this.repositorio.buscarPorId(pagamentoId)
    if (lido?.status !== StatusPagamento.AGUARDANDO_COBRANCA) return false

    const cobranca = await this.gateway.criarCobranca({
      pagamentoId: lido.id,
      descricao: lido.descricao,
      valorCentavos: lido.valor.centavos,
      expiraEm: lido.expiraEm,
      pagador: lido.pagador,
    })

    const pagamento = await this.unidadeDeTrabalho.executar(async () => {
      const atual = await this.repositorio.buscarPorId(pagamentoId)
      if (!atual?.registrarCobranca(cobranca)) return null
      await this.repositorio.salvar(atual)
      await this.caixaDeSaida.registrar(
        criarMensagem('CobrancaGerada', contextoDoPagamento(atual), {
          orcamentoId: atual.orcamentoId,
          pagamentoId: atual.id,
          valorCentavos: atual.valor.centavos,
          linkDePagamento: cobranca.link,
          expiraEm: atual.expiraEm.toISOString(),
        })
      )
      return atual
    })
    if (!pagamento) return false

    await this.notificacao.notificarCliente(
      `Seu orçamento foi aprovado. Pague em ${cobranca.link} até ${pagamento.expiraEm.toISOString()}.`,
      {
        destinatarioNome: pagamento.pagador.nome,
        destinatarioEmail: pagamento.pagador.email,
        pagamentoId: pagamento.id,
        ordemServicoId: pagamento.ordemServicoId,
      }
    )
    return true
  }
}

/**
 * Retentativa das cobranças que não chegaram ao Mercado Pago (provedor fora do
 * ar no momento da aprovação). Só pega as abertas há algum tempo, para não
 * disputar com a tentativa feita logo após a aprovação.
 */
export class GerarCobrancasPendentes {
  static readonly CARENCIA_MS = 30_000

  constructor(
    private readonly repositorio: RepositorioDePagamentos,
    private readonly gerarCobranca: GerarCobranca,
    private readonly relogio: Relogio
  ) {}

  async executar(limite = 10): Promise<{ geradas: number; falhas: unknown[] }> {
    const limiteDeAbertura = new Date(
      this.relogio.agora().getTime() - GerarCobrancasPendentes.CARENCIA_MS
    )
    const pendentes = await this.repositorio.aguardandoCobranca(limiteDeAbertura, limite)
    let geradas = 0
    const falhas: unknown[] = []
    for (const pagamento of pendentes) {
      try {
        if (await this.gerarCobranca.executar(pagamento.id)) geradas++
      } catch (erro) {
        falhas.push(erro)
      }
    }
    return { geradas, falhas }
  }
}

/** Compensação parcial: a cobrança ainda não paga do orçamento deixa de valer. */
export class CancelarCobrancaPendente {
  constructor(private readonly repositorio: RepositorioDePagamentos) {}

  async executar(entrada: { orcamentoId: string; motivo: string }): Promise<void> {
    const pagamento = await this.repositorio.buscarPorOrcamento(entrada.orcamentoId)
    if (pagamento?.cancelar(entrada.motivo)) await this.repositorio.salvar(pagamento)
  }
}

/** Encerra as cobranças não pagas no prazo (`PagamentoRecusado` com `EXPIRADO`). */
export class ExpirarCobrancasVencidas {
  constructor(
    private readonly repositorio: RepositorioDePagamentos,
    private readonly caixaDeSaida: CaixaDeSaida,
    private readonly unidadeDeTrabalho: UnidadeDeTrabalho,
    private readonly relogio: Relogio
  ) {}

  async executar(limite = 50): Promise<number> {
    const agora = this.relogio.agora()
    let expiradas = 0
    for (const { id } of await this.repositorio.vencidos(agora, limite)) {
      try {
        const expirou = await this.unidadeDeTrabalho.executar(async () => {
          const pagamento = await this.repositorio.buscarPorId(id)
          if (!pagamento?.expirar(agora)) return false
          await this.repositorio.salvar(pagamento)
          await this.caixaDeSaida.registrar(
            criarMensagem('PagamentoRecusado', contextoDoPagamento(pagamento), {
              pagamentoId: pagamento.id,
              motivo: 'EXPIRADO',
            })
          )
          return true
        })
        if (expirou) expiradas++
      } catch (erro) {
        // Outra instância tratou o mesmo pagamento (ou o webhook o confirmou).
        if (!(erro instanceof ConflitoDeConcorrencia)) throw erro
      }
    }
    return expiradas
  }
}
