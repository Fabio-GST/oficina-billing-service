import type { Mensagem } from './mensagem.js'
import type { CabecalhosDeRastreamento } from './rastreamento.js'

/**
 * Caixa de saída (outbox transacional, ADR 0010). O caso de uso registra aqui
 * a mensagem a publicar; ela é gravada na **mesma transação** que altera o
 * agregado e enviada ao broker depois, por um publicador em segundo plano.
 * Assim não existe estado alterado sem mensagem, nem mensagem sem estado.
 */
export interface CaixaDeSaida {
  registrar(mensagem: Mensagem<object>): Promise<void>
}

/** Mensagem pendente de publicação, com a referência para confirmá-la. */
export interface MensagemPendente {
  mensagem: Mensagem
  /** Contexto do trace capturado quando a mensagem foi registrada. */
  rastreamento: CabecalhosDeRastreamento
  confirmar(): Promise<void>
}

/** Lado do publicador: lê as pendentes na ordem em que foram registradas. */
export interface FilaDeSaida {
  pendentes(limite: number): Promise<MensagemPendente[]>
}

/** Envio efetivo ao broker (SNS em produção). */
export interface PublicadorDeMensagens {
  publicar(mensagem: Mensagem, rastreamento: CabecalhosDeRastreamento): Promise<void>
}
