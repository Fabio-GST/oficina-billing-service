import { Dinheiro } from '#shared/entities/objetos-de-valor/dinheiro'
import { cliente } from '#shared/frameworks-drivers/banco/contexto-transacional'
import { RepositorioSql } from '#shared/frameworks-drivers/banco/repositorio-sql'
import { data, json, lerData, lerDataOpcional, lerJson } from '#shared/frameworks-drivers/banco/sql'
import { Pagamento, StatusPagamento, type EstornoAutomatico } from '../../entities/pagamento.js'
import type { RepositorioDePagamentos } from '../../use-cases/ports/repositorio-de-pagamentos.js'

const TABELA = 'pagamentos'
const PENDENTES = [StatusPagamento.AGUARDANDO_COBRANCA, StatusPagamento.AGUARDANDO_PAGAMENTO]

export class RepositorioDePagamentosSql
  extends RepositorioSql<Pagamento>
  implements RepositorioDePagamentos
{
  protected readonly tabela = TABELA

  salvar(pagamento: Pagamento): Promise<void> {
    return this.gravar(pagamento)
  }

  async buscarPorId(id: string): Promise<Pagamento | null> {
    const linha = await cliente().from(TABELA).where('id', id).first()
    return linha ? this.reconstituir(linha) : null
  }

  async buscarPorOrcamento(orcamentoId: string): Promise<Pagamento | null> {
    const linha = await cliente().from(TABELA).where('orcamento_id', orcamentoId).first()
    return linha ? this.reconstituir(linha) : null
  }

  async aguardandoCobranca(abertasAntesDe: Date, limite: number): Promise<Pagamento[]> {
    const linhas = await cliente()
      .from(TABELA)
      .where('status', StatusPagamento.AGUARDANDO_COBRANCA)
      .where('criado_em', '<=', abertasAntesDe.toISOString())
      .orderBy('criado_em', 'asc')
      .limit(limite)
    return linhas.map((linha) => this.reconstituir(linha))
  }

  async vencidos(agora: Date, limite: number): Promise<Pagamento[]> {
    const linhas = await cliente()
      .from(TABELA)
      .whereIn('status', PENDENTES)
      .where('expira_em', '<=', agora.toISOString())
      .orderBy('expira_em', 'asc')
      .limit(limite)
    return linhas.map((linha) => this.reconstituir(linha))
  }

  protected paraLinha(pagamento: Pagamento): Record<string, unknown> {
    return {
      id: pagamento.id,
      orcamento_id: pagamento.orcamentoId,
      ordem_servico_id: pagamento.ordemServicoId,
      saga_id: pagamento.sagaId,
      valor_centavos: pagamento.valor.centavos,
      descricao: pagamento.descricao,
      pagador_nome: pagamento.pagador.nome,
      pagador_email: pagamento.pagador.email,
      status: pagamento.status,
      expira_em: data(pagamento.expiraEm),
      preferencia_id: pagamento.preferenciaId,
      link_de_pagamento: pagamento.linkDePagamento,
      id_externo: pagamento.idExterno,
      tentativas_recusadas: json(pagamento.tentativasRecusadas),
      estornos_automaticos: json(pagamento.estornosAutomaticos),
      confirmado_em: data(pagamento.confirmadoEm),
      nota_fiscal_numero: pagamento.notaFiscalNumero,
      estorno_id_externo: pagamento.estornoIdExterno,
      estornado_em: data(pagamento.estornadoEm),
      motivo: pagamento.motivo,
      criado_em: data(pagamento.criadoEm),
    }
  }

  protected paraDominio(linha: Record<string, any>): Pagamento {
    return Pagamento.reconstituir({
      id: linha.id,
      orcamentoId: linha.orcamento_id,
      ordemServicoId: linha.ordem_servico_id,
      sagaId: linha.saga_id,
      valor: Dinheiro.deCentavos(Number(linha.valor_centavos)),
      descricao: linha.descricao,
      pagador: { nome: linha.pagador_nome, email: linha.pagador_email ?? null },
      status: linha.status as StatusPagamento,
      expiraEm: lerData(linha.expira_em),
      preferenciaId: linha.preferencia_id ?? null,
      linkDePagamento: linha.link_de_pagamento ?? null,
      idExterno: linha.id_externo ?? null,
      tentativasRecusadas: lerJson<string[]>(linha.tentativas_recusadas),
      estornosAutomaticos: lerJson<EstornoAutomatico[]>(linha.estornos_automaticos),
      confirmadoEm: lerDataOpcional(linha.confirmado_em),
      notaFiscalNumero: linha.nota_fiscal_numero ?? null,
      estornoIdExterno: linha.estorno_id_externo ?? null,
      estornadoEm: lerDataOpcional(linha.estornado_em),
      motivo: linha.motivo ?? null,
      criadoEm: lerData(linha.criado_em),
    })
  }
}
