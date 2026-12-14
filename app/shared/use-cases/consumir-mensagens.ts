import type { Mensagem } from './mensagem.js'
import type { ProcessadorDeMensagens } from './processador-de-mensagens.js'
import type { CabecalhosDeRastreamento, PropagadorDeRastreamento } from './rastreamento.js'

/** Mensagem como chega da fila, ainda sem interpretação. */
export interface MensagemRecebida {
  corpo: string
  atributos: Record<string, string>
  /** Remove a mensagem da fila. Sem isso, ela volta a ser entregue. */
  confirmar(): Promise<void>
}

/** Fila de entrada do serviço (SQS em produção). */
export interface FilaDeEntrada {
  receber(): Promise<MensagemRecebida[]>
}

export interface RegistroDeFalhas {
  falha(mensagem: string, detalhes: Record<string, unknown>): void
}

const CAMPOS_OBRIGATORIOS = ['id', 'tipo', 'versao', 'sagaId', 'ordemServicoId', 'dados'] as const
const CABECALHOS_DE_RASTREAMENTO = ['traceparent', 'tracestate', 'newrelic']

/**
 * Interpreta o corpo recebido. Aceita o envelope puro (assinatura SNS com
 * entrega bruta) e o formato de notificação do SNS, em que o envelope vem
 * serializado no campo `Message` e os atributos em `MessageAttributes`.
 */
export function interpretar(recebida: Pick<MensagemRecebida, 'corpo' | 'atributos'>): {
  mensagem: Mensagem
  rastreamento: CabecalhosDeRastreamento
} {
  let conteudo = JSON.parse(recebida.corpo) as Record<string, unknown>
  const atributos: Record<string, string> = { ...recebida.atributos }

  if (conteudo.Type === 'Notification' && typeof conteudo.Message === 'string') {
    const doSns = (conteudo.MessageAttributes ?? {}) as Record<string, { Value?: string }>
    for (const [nome, atributo] of Object.entries(doSns)) {
      if (typeof atributo?.Value === 'string') atributos[nome] = atributo.Value
    }
    conteudo = JSON.parse(conteudo.Message) as Record<string, unknown>
  }

  const ausentes = CAMPOS_OBRIGATORIOS.filter((campo) => conteudo[campo] === undefined)
  if (ausentes.length > 0) {
    throw new Error(`Mensagem fora do contrato: faltam ${ausentes.join(', ')}.`)
  }

  const rastreamento: CabecalhosDeRastreamento = {}
  for (const nome of CABECALHOS_DE_RASTREAMENTO) {
    if (atributos[nome]) rastreamento[nome] = atributos[nome]
  }
  return { mensagem: conteudo as unknown as Mensagem, rastreamento }
}

/**
 * Uma rodada de consumo: recebe um lote, processa cada mensagem como
 * continuação do trace de origem e confirma as que deram certo.
 *
 * Mensagem que falha (erro do manipulador, corpo inválido, versão
 * desconhecida) **não** é confirmada: a fila a reentrega e, esgotadas as
 * tentativas, envia para a DLQ. A falha de uma não impede as demais do lote.
 */
export class ConsumirMensagens {
  constructor(
    private readonly fila: FilaDeEntrada,
    private readonly processador: ProcessadorDeMensagens,
    private readonly rastreamento: PropagadorDeRastreamento,
    private readonly registro: RegistroDeFalhas
  ) {}

  async executar(): Promise<{ recebidas: number; confirmadas: number }> {
    const lote = await this.fila.receber()
    let confirmadas = 0

    for (const recebida of lote) {
      try {
        const { mensagem, rastreamento } = interpretar(recebida)
        if (mensagem.versao !== 1) {
          throw new Error(`Versão ${mensagem.versao} de ${mensagem.tipo} não suportada.`)
        }
        await this.rastreamento.continuar(rastreamento, `Mensagem/${mensagem.tipo}`, () =>
          this.processador.processar(mensagem)
        )
        await recebida.confirmar()
        confirmadas++
      } catch (erro) {
        this.registro.falha('Falha ao processar mensagem; ela será reentregue pela fila.', {
          err: erro,
          corpo: recebida.corpo.slice(0, 500),
        })
      }
    }
    return { recebidas: lote.length, confirmadas }
  }
}
