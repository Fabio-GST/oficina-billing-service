import type { CaixaDeSaida, FilaDeSaida, MensagemPendente } from '#shared/use-cases/caixa-de-saida'
import type { Mensagem } from '#shared/use-cases/mensagem'
import type { RegistroDeMensagensProcessadas } from '#shared/use-cases/processador-de-mensagens'
import type {
  CabecalhosDeRastreamento,
  PropagadorDeRastreamento,
} from '#shared/use-cases/rastreamento'
import { cliente } from './contexto-transacional.js'
import { inserir, json, lerJson, linhasAfetadas } from './sql.js'

const SAIDA = 'mensagens_de_saida'
const PROCESSADAS = 'mensagens_processadas'

/** Retenção das mensagens publicadas e dos ids processados (igual à do SQS). */
export const RETENCAO_EM_DIAS = 14

/**
 * Caixa de saída (outbox) em tabela do PostgreSQL. `registrar` usa a transação
 * ativa, então a mensagem só existe se o agregado também for gravado.
 *
 * A coluna `sequencia` (autoincremento) dá a ordem de registro, inclusive entre
 * mensagens do mesmo milissegundo; `publicada_em` nula marca as pendentes.
 */
export class CaixaDeSaidaSql implements CaixaDeSaida, FilaDeSaida {
  constructor(private readonly rastreamento: PropagadorDeRastreamento) {}

  async registrar(mensagem: Mensagem<object>): Promise<void> {
    await inserir(SAIDA, {
      id: mensagem.id,
      tipo: mensagem.tipo,
      conteudo: json(mensagem),
      rastreamento: json(this.rastreamento.capturar()),
      registrada_em: new Date().toISOString(),
    })
  }

  async pendentes(limite: number): Promise<MensagemPendente[]> {
    const linhas = await cliente()
      .from(SAIDA)
      .whereNull('publicada_em')
      .orderBy('sequencia', 'asc')
      .limit(limite)
    return linhas.map((linha) => ({
      mensagem: lerJson<Mensagem>(linha.conteudo),
      rastreamento: lerJson<CabecalhosDeRastreamento>(linha.rastreamento ?? '{}'),
      confirmar: () => this.confirmar(linha.id),
    }))
  }

  /** Remove as mensagens já publicadas antes de `limite`. */
  async removerPublicadasAntesDe(limite: Date): Promise<number> {
    return linhasAfetadas(
      await cliente()
        .from(SAIDA)
        .whereNotNull('publicada_em')
        .where('publicada_em', '<', limite.toISOString())
        .delete()
    )
  }

  private async confirmar(id: string): Promise<void> {
    await cliente().from(SAIDA).where('id', id).update({ publicada_em: new Date().toISOString() })
  }
}

/** Ids das mensagens já consumidas, para a idempotência do consumidor. */
export class RegistroDeMensagensProcessadasSql implements RegistroDeMensagensProcessadas {
  async jaProcessada(id: string): Promise<boolean> {
    return Boolean(await cliente().from(PROCESSADAS).where('id', id).first())
  }

  async marcar(id: string): Promise<void> {
    await inserir(PROCESSADAS, { id, processada_em: new Date().toISOString() })
  }

  async removerAntesDe(limite: Date): Promise<number> {
    return linhasAfetadas(
      await cliente().from(PROCESSADAS).where('processada_em', '<', limite.toISOString()).delete()
    )
  }
}
