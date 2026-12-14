import type { FilaDeSaida, PublicadorDeMensagens } from './caixa-de-saida.js'

/**
 * Publica no broker as mensagens pendentes da caixa de saída, na ordem em que
 * foram registradas. Para na primeira falha para preservar a ordem; o que não
 * foi publicado continua pendente e é tentado na próxima rodada. Uma mensagem
 * publicada mas não confirmada (queda entre os dois passos) será publicada de
 * novo, e o consumidor idempotente a descarta.
 */
export class PublicarPendentes {
  constructor(
    private readonly fila: FilaDeSaida,
    private readonly publicador: PublicadorDeMensagens
  ) {}

  async executar(limite = 25): Promise<number> {
    const pendentes = await this.fila.pendentes(limite)
    let publicadas = 0
    for (const pendente of pendentes) {
      await this.publicador.publicar(pendente.mensagem, pendente.rastreamento)
      await pendente.confirmar()
      publicadas++
    }
    return publicadas
  }
}
