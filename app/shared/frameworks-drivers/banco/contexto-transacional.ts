import { AsyncLocalStorage } from 'node:async_hooks'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'

/**
 * Transação ativa no fluxo assíncrono atual. Os repositórios a usam sem que os
 * casos de uso precisem conhecer o Lucid: dentro de uma Unidade de Trabalho,
 * toda leitura e escrita participa da mesma transação.
 */
export const contextoTransacional = new AsyncLocalStorage<TransactionClientContract>()

/** Cliente de banco do fluxo atual: a transação ativa ou a conexão padrão. */
export function cliente() {
  return contextoTransacional.getStore() ?? db.connection()
}
