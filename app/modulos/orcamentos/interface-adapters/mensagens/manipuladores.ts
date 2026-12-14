import type { ManipuladorDeMensagem } from '#shared/use-cases/processador-de-mensagens'
import { contextoDe, type ItemDeContrato, type Mensagem } from '#shared/use-cases/mensagem'
import type { CancelarOrcamento, GerarOrcamento } from '../../use-cases/comandos-da-saga.js'

interface DadosGerarOrcamento {
  revisao: number
  cliente: { id: string; nome: string; email?: string }
  itens: ItemDeContrato[]
}

/** Comando `GerarOrcamento` → calcula o orçamento e responde `OrcamentoGerado`. */
export class AoReceberGerarOrcamento implements ManipuladorDeMensagem {
  readonly tipo = 'GerarOrcamento'

  constructor(private readonly gerarOrcamento: GerarOrcamento) {}

  async manipular(mensagem: Mensagem): Promise<void> {
    const dados = mensagem.dados as unknown as DadosGerarOrcamento
    await this.gerarOrcamento.executar({
      contexto: contextoDe(mensagem),
      revisao: dados.revisao,
      cliente: {
        id: dados.cliente.id,
        nome: dados.cliente.nome,
        email: dados.cliente.email ?? null,
      },
      itens: dados.itens,
    })
  }
}

/** Comando `CancelarOrcamento` → compensação. */
export class AoReceberCancelarOrcamento implements ManipuladorDeMensagem {
  readonly tipo = 'CancelarOrcamento'

  constructor(private readonly cancelarOrcamento: CancelarOrcamento) {}

  async manipular(mensagem: Mensagem): Promise<void> {
    const dados = mensagem.dados as unknown as { orcamentoId: string; motivo: string }
    await this.cancelarOrcamento.executar({
      contexto: contextoDe(mensagem),
      orcamentoId: dados.orcamentoId,
      motivo: dados.motivo,
    })
  }
}
