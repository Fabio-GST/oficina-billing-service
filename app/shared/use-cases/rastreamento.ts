/** Cabeçalhos de rastreamento distribuído (`traceparent`, `tracestate`, `newrelic`). */
export type CabecalhosDeRastreamento = Record<string, string>

/**
 * Porta de propagação de rastreamento. Leva o contexto do trace para dentro
 * das mensagens e o retoma no consumidor, de modo que uma requisição que
 * atravessa os três serviços pela fila apareça como um único trace.
 */
export interface PropagadorDeRastreamento {
  /** Cabeçalhos do trace em curso (vazio se não houver). */
  capturar(): CabecalhosDeRastreamento
  /** Executa `operacao` como continuação do trace descrito pelos cabeçalhos. */
  continuar<T>(
    cabecalhos: CabecalhosDeRastreamento,
    nome: string,
    operacao: () => Promise<T>
  ): Promise<T>
}

/** Sem agente de observabilidade (local e testes): não propaga nada. */
export class RastreamentoNulo implements PropagadorDeRastreamento {
  capturar(): CabecalhosDeRastreamento {
    return {}
  }

  continuar<T>(
    _c: CabecalhosDeRastreamento,
    _nome: string,
    operacao: () => Promise<T>
  ): Promise<T> {
    return operacao()
  }
}
