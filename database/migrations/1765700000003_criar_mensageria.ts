import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Caixa de saída (outbox) e registro de mensagens processadas (ADR 0010).
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('mensagens_de_saida', (table) => {
      // Ordem de registro, inclusive entre mensagens do mesmo milissegundo.
      table.bigIncrements('sequencia')
      table.string('id', 36).notNullable().unique()
      table.string('tipo', 60).notNullable()
      table.jsonb('conteudo').notNullable()
      table.jsonb('rastreamento').notNullable()
      table.timestamp('registrada_em', { useTz: true }).notNullable()
      table.timestamp('publicada_em', { useTz: true }).nullable()

      table.index(['publicada_em', 'sequencia'])
    })

    this.schema.createTable('mensagens_processadas', (table) => {
      table.string('id', 36).primary()
      table.timestamp('processada_em', { useTz: true }).notNullable()

      table.index(['processada_em'])
    })
  }

  async down() {
    this.schema.dropTable('mensagens_processadas')
    this.schema.dropTable('mensagens_de_saida')
  }
}
