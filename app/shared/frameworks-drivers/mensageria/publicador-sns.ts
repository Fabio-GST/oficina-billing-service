import { PublishCommand, SNSClient, type MessageAttributeValue } from '@aws-sdk/client-sns'
import type { PublicadorDeMensagens } from '#shared/use-cases/caixa-de-saida'
import type { Mensagem } from '#shared/use-cases/mensagem'
import type { CabecalhosDeRastreamento } from '#shared/use-cases/rastreamento'

const texto = (valor: string): MessageAttributeValue => ({ DataType: 'String', StringValue: valor })

/**
 * Publica no tópico SNS de eventos do ambiente (ADR 0009). O atributo `tipo`
 * é o que as filas dos outros serviços usam como filtro de assinatura; os
 * cabeçalhos de rastreamento seguem como atributos da mensagem.
 */
export class PublicadorSns implements PublicadorDeMensagens {
  constructor(
    private readonly topicoArn: string,
    private readonly cliente: Pick<SNSClient, 'send'> = new SNSClient({})
  ) {}

  async publicar(mensagem: Mensagem, rastreamento: CabecalhosDeRastreamento): Promise<void> {
    const atributos: Record<string, MessageAttributeValue> = {
      tipo: texto(mensagem.tipo),
      versao: { DataType: 'Number', StringValue: String(mensagem.versao) },
      sagaId: texto(mensagem.sagaId),
    }
    for (const [nome, valor] of Object.entries(rastreamento)) {
      atributos[nome] = texto(valor)
    }

    await this.cliente.send(
      new PublishCommand({
        TopicArn: this.topicoArn,
        Message: JSON.stringify(mensagem),
        MessageAttributes: atributos,
      })
    )
  }
}
