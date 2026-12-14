import { GetQueueAttributesCommand, SQSClient } from '@aws-sdk/client-sqs'
import type { MedidorDeFila, ProfundidadeDaFila } from '#shared/use-cases/monitorar-filas'

/** Lê a profundidade de uma fila SQS pelos atributos aproximados da própria fila. */
export class MedidorSqs implements MedidorDeFila {
  constructor(
    private readonly url: string,
    private readonly cliente: Pick<SQSClient, 'send'> = new SQSClient({})
  ) {}

  async medir(): Promise<ProfundidadeDaFila> {
    const { Attributes: atributos = {} } = await this.cliente.send(
      new GetQueueAttributesCommand({
        QueueUrl: this.url,
        AttributeNames: ['ApproximateNumberOfMessages', 'ApproximateNumberOfMessagesNotVisible'],
      })
    )
    return {
      visiveis: Number(atributos.ApproximateNumberOfMessages ?? 0),
      emProcessamento: Number(atributos.ApproximateNumberOfMessagesNotVisible ?? 0),
    }
  }
}
