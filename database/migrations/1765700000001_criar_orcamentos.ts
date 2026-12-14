import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'orcamentos'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.string('id', 36).primary()
      table.string('ordem_servico_id', 36).notNullable()
      table.string('saga_id', 36).notNullable()
      table.integer('revisao').notNullable()
      table.string('cliente_id', 36).notNullable()
      table.string('cliente_nome').notNullable()
      table.string('cliente_email').nullable()
      table.jsonb('itens').notNullable()
      table.bigInteger('total_centavos').notNullable()
      table.string('status', 30).notNullable()
      table.timestamp('gerado_em', { useTz: true }).notNullable()
      table.timestamp('expira_em', { useTz: true }).notNullable()
      table.timestamp('decidido_em', { useTz: true }).nullable()
      table.text('motivo').nullable()
      table.integer('versao').notNullable()
      table.timestamp('atualizado_em', { useTz: true }).notNullable()

      // Um orçamento por revisão do diagnóstico: o comando repetido não duplica.
      table.unique(['ordem_servico_id', 'revisao'])
      table.index(['status', 'expira_em'])
      table.index(['cliente_id'])
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
