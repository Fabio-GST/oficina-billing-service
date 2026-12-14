import type { ServicoDeNotificacao } from '#shared/use-cases/servico-de-notificacao'
import { ServicoDeNotificacaoLog } from './servico-de-notificacao-log.js'

/**
 * Avisos ao cliente (orçamento disponível, link de pagamento, pagamento
 * confirmado) são registrados em log estruturado, coletado pelo New Relic.
 * Um adaptador de e-mail pode substituir este sem mudar os casos de uso.
 */
export const servicoDeNotificacao: ServicoDeNotificacao = new ServicoDeNotificacaoLog()
