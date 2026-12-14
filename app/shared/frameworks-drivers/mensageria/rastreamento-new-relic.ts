import newrelic from 'newrelic'
import type {
  CabecalhosDeRastreamento,
  PropagadorDeRastreamento,
} from '#shared/use-cases/rastreamento'

/**
 * Propagação de trace pelo agente do New Relic (cabeçalhos W3C `traceparent` /
 * `tracestate` e o proprietário `newrelic`). O consumo de cada mensagem vira
 * uma transação de segundo plano ligada ao trace de quem a publicou.
 */
export class RastreamentoNewRelic implements PropagadorDeRastreamento {
  capturar(): CabecalhosDeRastreamento {
    const cabecalhos: CabecalhosDeRastreamento = {}
    newrelic.getTransaction().insertDistributedTraceHeaders(cabecalhos)
    return cabecalhos
  }

  continuar<T>(
    cabecalhos: CabecalhosDeRastreamento,
    nome: string,
    operacao: () => Promise<T>
  ): Promise<T> {
    return newrelic.startBackgroundTransaction(nome, 'Mensageria', () => {
      newrelic.getTransaction().acceptDistributedTraceHeaders('Queue', cabecalhos)
      return operacao()
    })
  }
}
