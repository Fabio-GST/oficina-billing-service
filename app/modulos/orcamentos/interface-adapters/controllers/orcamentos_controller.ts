import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import {
  apresentarOrcamento,
  apresentarOrcamentos,
} from '../presenters/apresentador-de-orcamento.js'
import { ListarOrcamentos, ObterOrcamento } from '../../use-cases/consultas.js'
import { AprovarOrcamento, RecusarOrcamento } from '../../use-cases/decisao-do-cliente.js'
import {
  listarOrcamentosValidator,
  recusarOrcamentoValidator,
} from '../../frameworks-drivers/validadores/orcamento_validadores.js'
import type { StatusOrcamento } from '../../entities/orcamento.js'

/** Rotas da oficina (papel `admin`): consulta e decisão no balcão. */
@inject()
export default class OrcamentosController {
  constructor(
    private listarOrcamentos: ListarOrcamentos,
    private obterOrcamento: ObterOrcamento,
    private aprovarOrcamento: AprovarOrcamento,
    private recusarOrcamento: RecusarOrcamento
  ) {}

  /**
   * @index
   * @tag Orçamentos
   * @summary Lista orçamentos, filtrando por status ou Ordem de Serviço
   * @paramQuery status - AGUARDANDO_APROVACAO, APROVADO, RECUSADO, EXPIRADO ou CANCELADO - @type(string)
   * @paramQuery ordemServicoId - Identificador (UUID) da Ordem de Serviço - @type(string)
   * @responseBody 200 - [{"id":"uuid","ordemServicoId":"uuid","revisao":1,"status":"AGUARDANDO_APROVACAO","cliente":{"id":"uuid","nome":"Maria"},"itens":[{"tipo":"SERVICO","referenciaId":"uuid","descricao":"Troca de óleo","precoUnitarioCentavos":12000,"quantidade":1,"subtotalCentavos":12000}],"totalCentavos":12000,"geradoEm":"2026-12-14T12:00:00.000Z","expiraEm":"2026-12-21T12:00:00.000Z","decididoEm":"","motivo":""}] - Orçamentos, mais recentes primeiro
   */
  async index({ request }: HttpContext) {
    const filtro = await request.validateUsing(listarOrcamentosValidator, { data: request.qs() })
    return apresentarOrcamentos(
      await this.listarOrcamentos.executar({
        status: filtro.status as StatusOrcamento | undefined,
        ordemServicoId: filtro.ordemServicoId,
      })
    )
  }

  /**
   * @show
   * @tag Orçamentos
   * @summary Orçamento com a situação da cobrança
   * @paramPath id - Identificador (UUID) do orçamento - @type(string)
   * @responseBody 200 - {"id":"uuid","status":"APROVADO","totalCentavos":12000,"cobranca":{"pagamentoId":"uuid","status":"AGUARDANDO_PAGAMENTO","valorCentavos":12000,"linkDePagamento":"https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=123","expiraEm":"2026-12-15T12:00:00.000Z","notaFiscalNumero":""}} - Orçamento encontrado
   * @responseBody 404 - {"erro":{"codigo":"RECURSO_NAO_ENCONTRADO","mensagem":"Orçamento não encontrado(a): uuid"}} - Orçamento inexistente
   */
  async show({ params }: HttpContext) {
    const { orcamento, cobranca } = await this.obterOrcamento.executar({ orcamentoId: params.id })
    return apresentarOrcamento(orcamento, cobranca)
  }

  /**
   * @aprovar
   * @tag Orçamentos
   * @summary Aprovação no balcão, em nome do cliente (publica OrcamentoAprovado e gera a cobrança)
   * @paramPath id - Identificador (UUID) do orçamento - @type(string)
   * @responseBody 200 - {"id":"uuid","status":"APROVADO","cobranca":{"pagamentoId":"uuid","status":"AGUARDANDO_PAGAMENTO","linkDePagamento":"https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=123"}} - Orçamento aprovado
   * @responseBody 422 - {"erro":{"codigo":"REGRA_DE_NEGOCIO_VIOLADA","mensagem":"O prazo para decidir sobre o orçamento terminou."}} - Fora do prazo ou já decidido
   */
  async aprovar({ params }: HttpContext) {
    const { orcamento, cobranca } = await this.aprovarOrcamento.executar({ orcamentoId: params.id })
    return apresentarOrcamento(orcamento, cobranca)
  }

  /**
   * @recusar
   * @tag Orçamentos
   * @summary Recusa no balcão, em nome do cliente (publica OrcamentoRecusado)
   * @paramPath id - Identificador (UUID) do orçamento - @type(string)
   * @requestBody {"motivo":"Vai fazer o serviço em outra oficina"}
   * @responseBody 200 - {"id":"uuid","status":"RECUSADO","motivo":"Vai fazer o serviço em outra oficina"} - Orçamento recusado
   */
  async recusar({ params, request }: HttpContext) {
    const { motivo } = await request.validateUsing(recusarOrcamentoValidator)
    return apresentarOrcamento(
      await this.recusarOrcamento.executar({ orcamentoId: params.id, motivo })
    )
  }
}
