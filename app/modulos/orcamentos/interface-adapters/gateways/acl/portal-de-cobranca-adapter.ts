import type { Orcamento } from '../../../entities/orcamento.js'
import type {
  PortalDeCobranca,
  ResumoDaCobranca,
} from '../../../use-cases/ports/portal-de-cobranca.js'
import type {
  AbrirCobranca,
  CancelarCobrancaPendente,
  GerarCobranca,
} from '#modulos/pagamentos/use-cases/cobranca'
import type { ObterPagamentoDoOrcamento } from '#modulos/pagamentos/use-cases/consultas'

/**
 * Adapter anticorrupção: traduz a linguagem de orçamentos para a de
 * pagamentos. É o único ponto do módulo de orçamentos que conhece o outro.
 */
export class PortalDeCobrancaAdapter implements PortalDeCobranca {
  constructor(
    private readonly abrir: AbrirCobranca,
    private readonly gerar: GerarCobranca,
    private readonly cancelar: CancelarCobrancaPendente,
    private readonly obter: ObterPagamentoDoOrcamento
  ) {}

  async abrirCobranca(orcamento: Orcamento): Promise<void> {
    await this.abrir.executar({
      orcamentoId: orcamento.id,
      ordemServicoId: orcamento.ordemServicoId,
      sagaId: orcamento.sagaId,
      valorCentavos: orcamento.total.centavos,
      descricao: `Oficina mecânica - orçamento da OS ${orcamento.ordemServicoId.slice(0, 8)} (revisão ${orcamento.revisao})`,
      pagador: { nome: orcamento.cliente.nome, email: orcamento.cliente.email },
    })
  }

  async gerarCheckout(orcamentoId: string): Promise<void> {
    const pagamento = await this.obter.executar(orcamentoId)
    if (pagamento) await this.gerar.executar(pagamento.id)
  }

  cancelarCobrancaPendente(orcamentoId: string, motivo: string): Promise<void> {
    return this.cancelar.executar({ orcamentoId, motivo })
  }

  async resumo(orcamentoId: string): Promise<ResumoDaCobranca | null> {
    const pagamento = await this.obter.executar(orcamentoId)
    if (!pagamento) return null
    return {
      pagamentoId: pagamento.id,
      status: pagamento.status,
      valorCentavos: pagamento.valor.centavos,
      linkDePagamento: pagamento.linkDePagamento,
      expiraEm: pagamento.expiraEm,
      notaFiscalNumero: pagamento.notaFiscalNumero,
    }
  }
}
