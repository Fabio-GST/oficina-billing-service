import type { Pagamento } from '../../entities/pagamento.js'

const iso = (data: Date | null) => (data ? data.toISOString() : null)

export function apresentarPagamento(pagamento: Pagamento) {
  return {
    id: pagamento.id,
    orcamentoId: pagamento.orcamentoId,
    ordemServicoId: pagamento.ordemServicoId,
    status: pagamento.status,
    valorCentavos: pagamento.valor.centavos,
    linkDePagamento: pagamento.linkDePagamento,
    expiraEm: pagamento.expiraEm.toISOString(),
    idExterno: pagamento.idExterno,
    tentativasRecusadas: pagamento.tentativasRecusadas.length,
    confirmadoEm: iso(pagamento.confirmadoEm),
    notaFiscalNumero: pagamento.notaFiscalNumero,
    estornadoEm: iso(pagamento.estornadoEm),
    estornosAutomaticos: pagamento.estornosAutomaticos,
    motivo: pagamento.motivo,
  }
}
