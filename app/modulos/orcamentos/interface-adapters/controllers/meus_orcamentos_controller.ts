import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import {
  apresentarOrcamento,
  apresentarOrcamentos,
} from '../presenters/apresentador-de-orcamento.js'
import { ListarOrcamentos, ObterOrcamento } from '../../use-cases/consultas.js'
import { AprovarOrcamento, RecusarOrcamento } from '../../use-cases/decisao-do-cliente.js'
import { recusarOrcamentoValidator } from '../../frameworks-drivers/validadores/orcamento_validadores.js'

/**
 * Portal do cliente (`/billing/me/budgets`): JWT de cliente emitido pela
 * Function de autenticação por CPF. O id do cliente vem da claim `sub`; o
 * cliente só enxerga e decide sobre os próprios orçamentos.
 */
@inject()
export default class MeusOrcamentosController {
  constructor(
    private listarOrcamentos: ListarOrcamentos,
    private obterOrcamento: ObterOrcamento,
    private aprovarOrcamento: AprovarOrcamento,
    private recusarOrcamento: RecusarOrcamento
  ) {}

  /**
   * @index
   * @tag Portal do Cliente
   * @summary Orçamentos do cliente autenticado
   * @description Requer JWT de **cliente** (`papel: cliente`).
   * @responseBody 200 - [{"id":"uuid","ordemServicoId":"uuid","revisao":1,"status":"AGUARDANDO_APROVACAO","totalCentavos":12000,"expiraEm":"2026-12-21T12:00:00.000Z"}] - Orçamentos do cliente
   * @responseBody 403 - {"erro":{"codigo":"ACESSO_NEGADO","mensagem":"Acesso restrito ao(s) papel(is): cliente."}} - Token de administrador
   */
  async index({ usuarioAutenticado }: HttpContext) {
    return apresentarOrcamentos(
      await this.listarOrcamentos.executar({ clienteId: usuarioAutenticado!.sub })
    )
  }

  /**
   * @show
   * @tag Portal do Cliente
   * @summary Orçamento do cliente, com o link de pagamento quando aprovado
   * @paramPath id - Identificador (UUID) do orçamento - @type(string)
   * @responseBody 200 - {"id":"uuid","status":"APROVADO","totalCentavos":12000,"cobranca":{"status":"AGUARDANDO_PAGAMENTO","linkDePagamento":"https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=123"}} - Orçamento do cliente
   * @responseBody 404 - {"erro":{"codigo":"RECURSO_NAO_ENCONTRADO","mensagem":"Orçamento não encontrado(a): uuid"}} - Inexistente ou de outro cliente
   */
  async show({ params, usuarioAutenticado }: HttpContext) {
    const { orcamento, cobranca } = await this.obterOrcamento.executar({
      orcamentoId: params.id,
      clienteId: usuarioAutenticado!.sub,
    })
    return apresentarOrcamento(orcamento, cobranca)
  }

  /**
   * @aprovar
   * @tag Portal do Cliente
   * @summary O cliente aprova o orçamento e recebe o link de pagamento do Mercado Pago
   * @description Publica `OrcamentoAprovado` e cria a cobrança. Se o Mercado Pago estiver indisponível, `cobranca.linkDePagamento` vem vazio e o link é gerado em segundo plano (consulte o orçamento de novo).
   * @paramPath id - Identificador (UUID) do orçamento - @type(string)
   * @responseBody 200 - {"id":"uuid","status":"APROVADO","cobranca":{"pagamentoId":"uuid","status":"AGUARDANDO_PAGAMENTO","valorCentavos":12000,"linkDePagamento":"https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=123","expiraEm":"2026-12-15T12:00:00.000Z"}} - Orçamento aprovado
   * @responseBody 422 - {"erro":{"codigo":"REGRA_DE_NEGOCIO_VIOLADA","mensagem":"O orçamento não aguarda decisão do cliente (status RECUSADO)."}} - Já decidido ou fora do prazo
   */
  async aprovar({ params, usuarioAutenticado }: HttpContext) {
    const { orcamento, cobranca } = await this.aprovarOrcamento.executar({
      orcamentoId: params.id,
      clienteId: usuarioAutenticado!.sub,
    })
    return apresentarOrcamento(orcamento, cobranca)
  }

  /**
   * @recusar
   * @tag Portal do Cliente
   * @summary O cliente recusa o orçamento (publica OrcamentoRecusado)
   * @paramPath id - Identificador (UUID) do orçamento - @type(string)
   * @requestBody {"motivo":"Achei caro"}
   * @responseBody 200 - {"id":"uuid","status":"RECUSADO","motivo":"Achei caro"} - Orçamento recusado
   */
  async recusar({ params, request, usuarioAutenticado }: HttpContext) {
    const { motivo } = await request.validateUsing(recusarOrcamentoValidator)
    return apresentarOrcamento(
      await this.recusarOrcamento.executar({
        orcamentoId: params.id,
        clienteId: usuarioAutenticado!.sub,
        motivo,
      })
    )
  }
}
