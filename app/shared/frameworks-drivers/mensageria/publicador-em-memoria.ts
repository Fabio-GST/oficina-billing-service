import type { PublicadorDeMensagens } from '#shared/use-cases/caixa-de-saida'
import type { Mensagem } from '#shared/use-cases/mensagem'

/**
 * Publicador sem broker: guarda as mensagens publicadas. Usado nos testes
 * (para verificar o que o serviço emitiu) e no desenvolvimento local.
 */
export class PublicadorEmMemoria implements PublicadorDeMensagens {
  readonly publicadas: Mensagem[] = []

  async publicar(mensagem: Mensagem): Promise<void> {
    this.publicadas.push(mensagem)
  }

  limpar(): void {
    this.publicadas.length = 0
  }
}
