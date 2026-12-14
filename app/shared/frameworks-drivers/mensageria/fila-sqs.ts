import { DeleteMessageCommand, ReceiveMessageCommand, SQSClient } from '@aws-sdk/client-sqs'
import type { FilaDeEntrada, MensagemRecebida } from '#shared/use-cases/consumir-mensagens'

/**
 * Fila SQS do serviço, lida por *long polling* (até 20 s aguardando mensagens,
 * o que evita chamadas vazias). A mensagem só é apagada quando o consumidor
 * confirma; caso contrário reaparece após o tempo de visibilidade.
 */
export class FilaSqs implements FilaDeEntrada {
  constructor(
    private readonly url: string,
    private readonly cliente: Pick<SQSClient, 'send'> = new SQSClient({}),
    private readonly esperaEmSegundos = 20
  ) {}

  async receber(): Promise<MensagemRecebida[]> {
    const resposta = await this.cliente.send(
      new ReceiveMessageCommand({
        QueueUrl: this.url,
        MaxNumberOfMessages: 10,
        WaitTimeSeconds: this.esperaEmSegundos,
        MessageAttributeNames: ['All'],
      })
    )

    return (resposta.Messages ?? []).map((bruta) => {
      const atributos: Record<string, string> = {}
      for (const [nome, atributo] of Object.entries(bruta.MessageAttributes ?? {})) {
        if (atributo.StringValue !== undefined) atributos[nome] = atributo.StringValue
      }
      return {
        corpo: bruta.Body ?? '',
        atributos,
        confirmar: async () => {
          await this.cliente.send(
            new DeleteMessageCommand({ QueueUrl: this.url, ReceiptHandle: bruta.ReceiptHandle })
          )
        },
      }
    })
  }
}
