import db from '@adonisjs/lucid/services/db'
import type { UnidadeDeTrabalho } from '#shared/use-cases/unidade-de-trabalho'
import { publicarAposCommit } from '#shared/use-cases/coletor-de-eventos'
import { contextoTransacional } from './contexto-transacional.js'

/**
 * Unidade de Trabalho sobre uma transação do PostgreSQL. Agregados, mensagens
 * da caixa de saída e a marca de mensagem processada são confirmados juntos.
 *
 * Chamadas aninhadas reaproveitam a transação já aberta, de modo que um caso
 * de uso pode chamar outro sem dividir a atomicidade.
 */
export class UnidadeDeTrabalhoLucid implements UnidadeDeTrabalho {
  async executar<T>(operacao: () => Promise<T>): Promise<T> {
    if (contextoTransacional.getStore()) return operacao()
    return publicarAposCommit(() =>
      db.transaction((trx) => contextoTransacional.run(trx, operacao))
    )
  }
}
