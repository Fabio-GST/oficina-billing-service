import { Dinheiro } from '#shared/entities/objetos-de-valor/dinheiro'
import { cliente } from '#shared/frameworks-drivers/banco/contexto-transacional'
import { RepositorioSql } from '#shared/frameworks-drivers/banco/repositorio-sql'
import { data, json, lerData, lerDataOpcional, lerJson } from '#shared/frameworks-drivers/banco/sql'
import { Orcamento, StatusOrcamento } from '../../entities/orcamento.js'
import { ItemDoOrcamento, type TipoDeItem } from '../../entities/item-do-orcamento.js'
import type {
  FiltroDeOrcamentos,
  RepositorioDeOrcamentos,
} from '../../use-cases/ports/repositorio-de-orcamentos.js'

interface ItemGravado {
  tipo: TipoDeItem
  referenciaId: string
  descricao: string
  precoUnitarioCentavos: number
  quantidade: number
}

const TABELA = 'orcamentos'

export class RepositorioDeOrcamentosSql
  extends RepositorioSql<Orcamento>
  implements RepositorioDeOrcamentos
{
  protected readonly tabela = TABELA

  salvar(orcamento: Orcamento): Promise<void> {
    return this.gravar(orcamento)
  }

  async buscarPorId(id: string): Promise<Orcamento | null> {
    const linha = await cliente().from(TABELA).where('id', id).first()
    return linha ? this.reconstituir(linha) : null
  }

  async buscarPorRevisao(ordemServicoId: string, revisao: number): Promise<Orcamento | null> {
    const linha = await cliente()
      .from(TABELA)
      .where({ ordem_servico_id: ordemServicoId, revisao })
      .first()
    return linha ? this.reconstituir(linha) : null
  }

  async listar(filtro: FiltroDeOrcamentos): Promise<Orcamento[]> {
    const consulta = cliente().from(TABELA)
    if (filtro.status) consulta.where('status', filtro.status)
    if (filtro.ordemServicoId) consulta.where('ordem_servico_id', filtro.ordemServicoId)
    if (filtro.clienteId) consulta.where('cliente_id', filtro.clienteId)
    const linhas = await consulta.orderBy('gerado_em', 'desc').orderBy('revisao', 'desc').limit(200)
    return linhas.map((linha) => this.reconstituir(linha))
  }

  async vencidos(agora: Date, limite: number): Promise<Orcamento[]> {
    const linhas = await cliente()
      .from(TABELA)
      .where('status', StatusOrcamento.AGUARDANDO_APROVACAO)
      .where('expira_em', '<=', agora.toISOString())
      .orderBy('expira_em', 'asc')
      .limit(limite)
    return linhas.map((linha) => this.reconstituir(linha))
  }

  protected paraLinha(orcamento: Orcamento): Record<string, unknown> {
    const itens: ItemGravado[] = orcamento.itens.map((item) => ({
      tipo: item.tipo,
      referenciaId: item.referenciaId,
      descricao: item.descricao,
      precoUnitarioCentavos: item.precoUnitario.centavos,
      quantidade: item.quantidade,
    }))
    return {
      id: orcamento.id,
      ordem_servico_id: orcamento.ordemServicoId,
      saga_id: orcamento.sagaId,
      revisao: orcamento.revisao,
      cliente_id: orcamento.cliente.id,
      cliente_nome: orcamento.cliente.nome,
      cliente_email: orcamento.cliente.email,
      itens: json(itens),
      total_centavos: orcamento.total.centavos,
      status: orcamento.status,
      gerado_em: data(orcamento.geradoEm),
      expira_em: data(orcamento.expiraEm),
      decidido_em: data(orcamento.decididoEm),
      motivo: orcamento.motivo,
    }
  }

  protected paraDominio(linha: Record<string, any>): Orcamento {
    return Orcamento.reconstituir({
      id: linha.id,
      ordemServicoId: linha.ordem_servico_id,
      sagaId: linha.saga_id,
      revisao: Number(linha.revisao),
      cliente: { id: linha.cliente_id, nome: linha.cliente_nome, email: linha.cliente_email },
      itens: lerJson<ItemGravado[]>(linha.itens).map((item) =>
        ItemDoOrcamento.criar({
          tipo: item.tipo,
          referenciaId: item.referenciaId,
          descricao: item.descricao,
          precoUnitario: Dinheiro.deCentavos(item.precoUnitarioCentavos),
          quantidade: item.quantidade,
        })
      ),
      status: linha.status as StatusOrcamento,
      geradoEm: lerData(linha.gerado_em),
      expiraEm: lerData(linha.expira_em),
      decididoEm: lerDataOpcional(linha.decidido_em),
      motivo: linha.motivo ?? null,
    })
  }
}
