import type { ContextoDaSaga } from '#shared/use-cases/mensagem'
import type { Pagamento } from '../entities/pagamento.js'

/** Contexto da Saga para mensagens originadas no pagamento (webhook, prazos). */
export function contextoDoPagamento(pagamento: Pagamento, causadaPor?: string): ContextoDaSaga {
  return {
    sagaId: pagamento.sagaId,
    ordemServicoId: pagamento.ordemServicoId,
    ...(causadaPor ? { causadaPor } : {}),
  }
}
