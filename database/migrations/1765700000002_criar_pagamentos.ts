import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  protected tableName = 'pagamentos'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.string('id', 36).primary()
      // Uma cobrança por orçamento aprovado.
      table.string('orcamento_id', 36).notNullable().unique()
      table.string('ordem_servico_id', 36).notNullable()
      table.string('saga_id', 36).notNullable()
      table.bigInteger('valor_centavos').notNullable()
      table.string('descricao').notNullable()
      table.string('pagador_nome').notNullable()
      table.string('pagador_email').nullable()
      table.string('status', 30).notNullable()
      table.timestamp('expira_em', { useTz: true }).notNullable()
      table.string('preferencia_id').nullable()
      table.text('link_de_pagamento').nullable()
      table.string('id_externo').nullable()
      table.jsonb('tentativas_recusadas').notNullable()
      table.jsonb('estornos_automaticos').notNullable()
      table.timestamp('confirmado_em', { useTz: true }).nullable()
      table.string('nota_fiscal_numero').nullable()
      table.string('estorno_id_externo').nullable()
      table.timestamp('estornado_em', { useTz: true }).nullable()
      table.text('motivo').nullable()
      table.timestamp('criado_em', { useTz: true }).notNullable()
      table.integer('versao').notNullable()
      table.timestamp('atualizado_em', { useTz: true }).notNullable()

      table.index(['status', 'expira_em'])
      table.index(['status', 'criado_em'])
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
