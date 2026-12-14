import type { ManipuladorDeMensagem } from '#shared/use-cases/processador-de-mensagens'
import { contextoDe, type Mensagem } from '#shared/use-cases/mensagem'
import type { EstornarPagamento } from '../../use-cases/estorno.js'

/** Comando `EstornarPagamento` → compensação financeira. */
export class AoReceberEstornarPagamento implements ManipuladorDeMensagem {
  readonly tipo = 'EstornarPagamento'

  constructor(private readonly estornarPagamento: EstornarPagamento) {}

  async manipular(mensagem: Mensagem): Promise<void> {
    const dados = mensagem.dados as unknown as { pagamentoId: string; motivo: string }
    await this.estornarPagamento.executar({
      contexto: contextoDe(mensagem),
      pagamentoId: dados.pagamentoId,
      motivo: dados.motivo,
    })
  }
}
