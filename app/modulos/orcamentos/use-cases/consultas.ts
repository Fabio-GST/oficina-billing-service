import type { Orcamento } from '../entities/orcamento.js'
import type {
  FiltroDeOrcamentos,
  RepositorioDeOrcamentos,
} from './ports/repositorio-de-orcamentos.js'
import type { PortalDeCobranca } from './ports/portal-de-cobranca.js'
import { carregarVisivel, type DecisaoDoCliente } from './decisao-do-cliente.js'
import type { OrcamentoComCobranca } from './dtos.js'

export class ListarOrcamentos {
  constructor(private readonly repositorio: RepositorioDeOrcamentos) {}

  executar(filtro: FiltroDeOrcamentos): Promise<Orcamento[]> {
    return this.repositorio.listar(filtro)
  }
}

/** Orçamento com a situação da cobrança (link de pagamento, nota fiscal). */
export class ObterOrcamento {
  constructor(
    private readonly repositorio: RepositorioDeOrcamentos,
    private readonly cobranca: PortalDeCobranca
  ) {}

  async executar(consulta: DecisaoDoCliente): Promise<OrcamentoComCobranca> {
    const orcamento = await carregarVisivel(this.repositorio, consulta)
    return { orcamento, cobranca: await this.cobranca.resumo(orcamento.id) }
  }
}
