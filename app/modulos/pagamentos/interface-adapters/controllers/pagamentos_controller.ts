import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { apresentarPagamento } from '../presenters/apresentador-de-pagamento.js'
import { ObterPagamento } from '../../use-cases/consultas.js'

@inject()
export default class PagamentosController {
  constructor(private obterPagamento: ObterPagamento) {}

  /**
   * @show
   * @tag Pagamentos
   * @summary Pagamento de um orçamento: cobrança, confirmação, nota fiscal e estorno
   * @paramPath id - Identificador (UUID) do pagamento - @type(string)
   * @responseBody 200 - {"id":"uuid","orcamentoId":"uuid","ordemServicoId":"uuid","status":"CONFIRMADO","valorCentavos":12000,"linkDePagamento":"https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=123","expiraEm":"2026-12-15T12:00:00.000Z","idExterno":"1234567890","tentativasRecusadas":0,"confirmadoEm":"2026-12-14T13:00:00.000Z","notaFiscalNumero":"NF-20261214-1A2B3C4D","estornadoEm":"","estornosAutomaticos":[],"motivo":""} - Pagamento encontrado
   * @responseBody 404 - {"erro":{"codigo":"RECURSO_NAO_ENCONTRADO","mensagem":"Pagamento não encontrado(a): uuid"}} - Inexistente
   */
  async show({ params }: HttpContext) {
    return apresentarPagamento(await this.obterPagamento.executar(params.id))
  }

  /**
   * @checkout
   * @tag Pagamentos
   * @summary Checkout simulado (ambientes sem Mercado Pago): valor e como confirmar
   * @paramPath id - Identificador (UUID) do pagamento - @type(string)
   * @responseBody 200 - {"pagamentoId":"uuid","valorCentavos":12000,"status":"AGUARDANDO_PAGAMENTO","instrucao":"Confirme com POST /billing/webhooks/mercado-pago/simulation"} - Checkout simulado
   */
  async checkout({ params }: HttpContext) {
    const pagamento = await this.obterPagamento.executar(params.id)
    return {
      pagamentoId: pagamento.id,
      valorCentavos: pagamento.valor.centavos,
      status: pagamento.status,
      instrucao: 'Confirme com POST /billing/webhooks/mercado-pago/simulation',
    }
  }
}
