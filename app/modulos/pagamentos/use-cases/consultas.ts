import { RecursoNaoEncontrado } from '#shared/entities/erros'
import type { Pagamento } from '../entities/pagamento.js'
import type { RepositorioDePagamentos } from './ports/repositorio-de-pagamentos.js'

export class ObterPagamento {
  constructor(private readonly repositorio: RepositorioDePagamentos) {}

  async executar(id: string): Promise<Pagamento> {
    const pagamento = await this.repositorio.buscarPorId(id)
    if (!pagamento) throw new RecursoNaoEncontrado('Pagamento', id)
    return pagamento
  }
}

export class ObterPagamentoDoOrcamento {
  constructor(private readonly repositorio: RepositorioDePagamentos) {}

  executar(orcamentoId: string): Promise<Pagamento | null> {
    return this.repositorio.buscarPorOrcamento(orcamentoId)
  }
}
