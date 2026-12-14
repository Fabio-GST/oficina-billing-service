import type { Orcamento } from '../entities/orcamento.js'
import type { ResumoDaCobranca } from './ports/portal-de-cobranca.js'

export interface OrcamentoComCobranca {
  orcamento: Orcamento
  cobranca: ResumoDaCobranca | null
}
