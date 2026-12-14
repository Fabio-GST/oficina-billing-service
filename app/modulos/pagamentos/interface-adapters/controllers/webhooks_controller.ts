import { randomUUID, timingSafeEqual } from 'node:crypto'
import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import {
  AplicarSituacaoDoPagamento,
  ProcessarNotificacaoDePagamento,
} from '../../use-cases/confirmacao.js'
import { ObterPagamento } from '../../use-cases/consultas.js'
import { VerificadorDeWebhookMercadoPago } from '../../frameworks-drivers/mercado-pago/assinatura-do-webhook.js'
import { PREFIXO_SIMULADO } from '../../frameworks-drivers/mercado-pago/gateway-simulado.js'
import { ConfiguracaoDaSimulacao } from '../../frameworks-drivers/configuracao-da-simulacao.js'
import { simularPagamentoValidator } from '../../frameworks-drivers/validadores/pagamento_validadores.js'

const iguais = (a: string, b: string) => {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/**
 * Notificações de pagamento. Rotas públicas (o Mercado Pago não envia JWT): a
 * autenticidade vem da assinatura `x-signature` ou, na simulação, de um
 * segredo que só existe em homologação.
 */
@inject()
export default class WebhooksController {
  constructor(
    private verificador: VerificadorDeWebhookMercadoPago,
    private processarNotificacao: ProcessarNotificacaoDePagamento,
    private aplicarSituacao: AplicarSituacaoDoPagamento,
    private obterPagamento: ObterPagamento,
    private simulacao: ConfiguracaoDaSimulacao
  ) {}

  /**
   * @mercadoPago
   * @tag Webhooks
   * @summary Notificação de pagamento do Mercado Pago (assinada com x-signature)
   * @description O corpo só identifica o pagamento: a situação é consultada na API do Mercado Pago. Responde 200 também para tópicos que não interessam, para o Mercado Pago não reenviar.
   * @paramQuery data.id - Id do pagamento no Mercado Pago - @type(string)
   * @paramQuery type - Tópico da notificação (payment) - @type(string)
   * @requestBody {"action":"payment.updated","type":"payment","data":{"id":"1234567890"}}
   * @responseBody 200 - {"recebida":true,"efeito":"confirmado"} - Notificação processada
   * @responseBody 401 - {"erro":{"codigo":"NAO_AUTENTICADO","mensagem":"Assinatura do webhook inválida."}} - Assinatura ausente ou inválida
   */
  async mercadoPago({ request, response, logger }: HttpContext) {
    const corpo = request.body() as { type?: string; data?: { id?: unknown } }
    const consulta = request.qs() as Record<string, string | undefined>
    const idDoRecurso = consulta['data.id'] ?? (corpo.data?.id ? String(corpo.data.id) : undefined)

    const autentica = this.verificador.valido({
      assinatura: request.header('x-signature'),
      idDaRequisicao: request.header('x-request-id'),
      idDoRecurso,
    })
    if (!autentica) {
      logger.warn({ idDoRecurso }, 'webhook do Mercado Pago com assinatura inválida')
      return response.unauthorized({
        erro: { codigo: 'NAO_AUTENTICADO', mensagem: 'Assinatura do webhook inválida.' },
      })
    }

    const topico = consulta.type ?? consulta.topic ?? corpo.type
    if (topico !== 'payment' || !idDoRecurso) return { recebida: true, efeito: 'ignorada' }

    const efeito = await this.processarNotificacao.executar(idDoRecurso)
    logger.info({ idExterno: idDoRecurso, efeito }, 'notificação de pagamento processada')
    return { recebida: true, efeito }
  }

  /**
   * @simular
   * @tag Webhooks
   * @summary Simula a notificação de um pagamento (somente homologação)
   * @description Protegida pelo cabeçalho `x-simulacao-segredo`. Não existe em produção. Aplica ao pagamento a situação informada, como se viesse do Mercado Pago; um pagamento simulado é estornado localmente.
   * @requestBody {"pagamentoId":"uuid","situacao":"APROVADO"}
   * @responseBody 200 - {"idExterno":"SIMULADO-uuid","efeito":"confirmado"} - Situação aplicada
   * @responseBody 404 - {"erro":{"codigo":"RECURSO_NAO_ENCONTRADO","mensagem":"Rota não encontrada."}} - Simulação desligada ou segredo inválido
   */
  async simular({ request, response }: HttpContext) {
    const segredo = this.simulacao.segredo
    const informado = request.header('x-simulacao-segredo') ?? ''
    if (!segredo || !iguais(informado, segredo)) {
      return response.notFound({
        erro: { codigo: 'RECURSO_NAO_ENCONTRADO', mensagem: 'Rota não encontrada.' },
      })
    }

    const entrada = await request.validateUsing(simularPagamentoValidator)
    const pagamento = await this.obterPagamento.executar(entrada.pagamentoId)
    const idExterno = `${PREFIXO_SIMULADO}${randomUUID()}`
    const efeito = await this.aplicarSituacao.executar({
      pagamentoId: pagamento.id,
      idExterno,
      situacao: entrada.situacao,
      valorCentavos: entrada.valorCentavos ?? pagamento.valor.centavos,
    })
    return { idExterno, efeito }
  }
}
