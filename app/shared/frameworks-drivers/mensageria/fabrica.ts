import env from '#start/env'
import { RastreamentoNulo, type PropagadorDeRastreamento } from '#shared/use-cases/rastreamento'

/**
 * Seleciona a propagação de rastreamento: com `NEW_RELIC_LICENSE_KEY` definida
 * usa o agente do New Relic; sem ela (local e testes) não propaga nada — e o
 * módulo `newrelic` nem chega a ser importado.
 */
async function criarRastreamento(): Promise<PropagadorDeRastreamento> {
  if (!env.get('NEW_RELIC_LICENSE_KEY')) {
    return new RastreamentoNulo()
  }
  const { RastreamentoNewRelic } = await import('./rastreamento-new-relic.js')
  return new RastreamentoNewRelic()
}

export const rastreamento = await criarRastreamento()
