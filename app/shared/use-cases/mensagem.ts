import { randomUUID } from 'node:crypto'

/** Serviço de origem das mensagens deste repositório. */
export const ORIGEM = 'billing'

/**
 * Envelope de toda mensagem trocada entre os microsserviços. O contrato (campos
 * e o conteúdo de `dados` por `tipo`) está em `docs/contratos` do repositório
 * oficina-api, fonte única dos contratos.
 */
export interface Mensagem<D = Record<string, unknown>> {
  id: string
  tipo: string
  versao: number
  origem: string
  sagaId: string
  ordemServicoId: string
  causadaPor?: string
  ocorridoEm: string
  dados: D
}

/** Identificação da Saga e da mensagem que motivou a ação em curso. */
export interface ContextoDaSaga {
  sagaId: string
  ordemServicoId: string
  causadaPor?: string
}

export function criarMensagem<D extends object>(
  tipo: string,
  contexto: ContextoDaSaga,
  dados: D
): Mensagem<D> {
  return {
    id: randomUUID(),
    tipo,
    versao: 1,
    origem: ORIGEM,
    sagaId: contexto.sagaId,
    ordemServicoId: contexto.ordemServicoId,
    ...(contexto.causadaPor ? { causadaPor: contexto.causadaPor } : {}),
    ocorridoEm: new Date().toISOString(),
    dados,
  }
}

/** Contexto para responder a uma mensagem recebida. */
export function contextoDe(mensagem: Mensagem<unknown>): ContextoDaSaga {
  return {
    sagaId: mensagem.sagaId,
    ordemServicoId: mensagem.ordemServicoId,
    causadaPor: mensagem.id,
  }
}

/** Item de serviço ou peça, como trafega nos contratos (valores em centavos). */
export interface ItemDeContrato {
  tipo: 'SERVICO' | 'PECA'
  referenciaId: string
  descricao: string
  precoUnitarioCentavos: number
  quantidade: number
}
