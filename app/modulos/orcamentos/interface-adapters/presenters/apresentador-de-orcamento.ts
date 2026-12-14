import type { Orcamento } from '../../entities/orcamento.js'
import type { ResumoDaCobranca } from '../../use-cases/ports/portal-de-cobranca.js'

const iso = (data: Date | null) => (data ? data.toISOString() : null)

export function apresentarCobranca(cobranca: ResumoDaCobranca | null) {
  if (!cobranca) return null
  return {
    pagamentoId: cobranca.pagamentoId,
    status: cobranca.status,
    valorCentavos: cobranca.valorCentavos,
    linkDePagamento: cobranca.linkDePagamento,
    expiraEm: cobranca.expiraEm.toISOString(),
    notaFiscalNumero: cobranca.notaFiscalNumero,
  }
}

export function apresentarOrcamento(orcamento: Orcamento, cobranca?: ResumoDaCobranca | null) {
  return {
    id: orcamento.id,
    ordemServicoId: orcamento.ordemServicoId,
    revisao: orcamento.revisao,
    status: orcamento.status,
    cliente: { id: orcamento.cliente.id, nome: orcamento.cliente.nome },
    itens: orcamento.itens.map((item) => ({
      tipo: item.tipo,
      referenciaId: item.referenciaId,
      descricao: item.descricao,
      precoUnitarioCentavos: item.precoUnitario.centavos,
      quantidade: item.quantidade,
      subtotalCentavos: item.subtotal.centavos,
    })),
    totalCentavos: orcamento.total.centavos,
    geradoEm: orcamento.geradoEm.toISOString(),
    expiraEm: orcamento.expiraEm.toISOString(),
    decididoEm: iso(orcamento.decididoEm),
    motivo: orcamento.motivo,
    ...(cobranca === undefined ? {} : { cobranca: apresentarCobranca(cobranca) }),
  }
}

export function apresentarOrcamentos(orcamentos: Orcamento[]) {
  return orcamentos.map((orcamento) => apresentarOrcamento(orcamento))
}
