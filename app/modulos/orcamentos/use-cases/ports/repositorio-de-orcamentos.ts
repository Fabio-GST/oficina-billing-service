import type { Orcamento, StatusOrcamento } from '../../entities/orcamento.js'

export interface FiltroDeOrcamentos {
  status?: StatusOrcamento
  ordemServicoId?: string
  clienteId?: string
}

export interface RepositorioDeOrcamentos {
  salvar(orcamento: Orcamento): Promise<void>
  buscarPorId(id: string): Promise<Orcamento | null>
  buscarPorRevisao(ordemServicoId: string, revisao: number): Promise<Orcamento | null>
  /** Mais recentes primeiro. */
  listar(filtro: FiltroDeOrcamentos): Promise<Orcamento[]>
  /** Aguardando aprovação com o prazo vencido. */
  vencidos(agora: Date, limite: number): Promise<Orcamento[]>
}
