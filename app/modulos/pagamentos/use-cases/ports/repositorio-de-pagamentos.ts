import type { Pagamento } from '../../entities/pagamento.js'

export interface RepositorioDePagamentos {
  salvar(pagamento: Pagamento): Promise<void>
  buscarPorId(id: string): Promise<Pagamento | null>
  buscarPorOrcamento(orcamentoId: string): Promise<Pagamento | null>
  /** Cobranças ainda não criadas no Mercado Pago, abertas antes de `abertasAntesDe`. */
  aguardandoCobranca(abertasAntesDe: Date, limite: number): Promise<Pagamento[]>
  /** Cobranças pendentes com o prazo de pagamento vencido. */
  vencidos(agora: Date, limite: number): Promise<Pagamento[]>
}
