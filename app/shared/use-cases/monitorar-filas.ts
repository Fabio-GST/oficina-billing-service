import type { Telemetria } from './telemetria.js'

/** Quantas mensagens uma fila tem agora (valores aproximados, como o SQS informa). */
export interface ProfundidadeDaFila {
  /** Esperando um consumidor. Numa DLQ, são as mensagens que esgotaram as tentativas. */
  visiveis: number
  /** Recebidas e ainda não confirmadas (em processamento ou aguardando nova tentativa). */
  emProcessamento: number
}

/** Porta para ler a profundidade de uma fila sem conhecer o fornecedor. */
export interface MedidorDeFila {
  medir(): Promise<ProfundidadeDaFila>
}

export interface FilaMonitorada {
  /** `principal` ou `dlq`. */
  papel: 'principal' | 'dlq'
  medidor: MedidorDeFila
}

/**
 * Registra a profundidade da fila do serviço e da sua DLQ como o evento
 * `FilaDeMensagens { servico, fila, visiveis, emProcessamento }`. É a base do
 * painel de mensageria e do alerta de mensagens na DLQ (etapa 8). Uma fila que
 * não pôde ser lida não impede a medição das outras; o erro volta ao laço.
 */
export class MonitorarFilas {
  constructor(
    private readonly servico: string,
    private readonly filas: FilaMonitorada[],
    private readonly telemetria: Telemetria
  ) {}

  async executar(): Promise<void> {
    const resultados = await Promise.allSettled(
      this.filas.map(async ({ papel, medidor }) => {
        const { visiveis, emProcessamento } = await medidor.medir()
        this.telemetria.registrarEvento('FilaDeMensagens', {
          servico: this.servico,
          fila: papel,
          visiveis,
          emProcessamento,
        })
      })
    )
    const falha = resultados.find((r): r is PromiseRejectedResult => r.status === 'rejected')
    if (falha) throw falha.reason
  }
}
