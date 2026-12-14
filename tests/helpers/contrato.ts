import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { Mensagem } from '#shared/use-cases/mensagem'

/*
 * Valida mensagens contra o contrato compartilhado entre os microsserviços.
 * A fonte única do contrato é `docs/contratos/mensagens.schema.json` do
 * repositório oficina-api; `tests/contratos/mensagens.schema.json` é uma cópia
 * usada só nestes testes e deve ser atualizada junto com o original.
 */
const require = createRequire(import.meta.url)
const Ajv = require('ajv')
const addFormats = require('ajv-formats')

const esquema = JSON.parse(
  readFileSync(new URL('../contratos/mensagens.schema.json', import.meta.url), 'utf8')
)

const ajv = new Ajv({ allErrors: true, strict: false })
addFormats(ajv)
ajv.addSchema(esquema, 'mensagens')
const validarEnvelope = ajv.getSchema('mensagens')

/** Devolve os erros de contrato da mensagem (vazio quando está conforme). */
export function errosDeContrato(mensagem: Mensagem<unknown>): string[] {
  const erros: string[] = []
  if (!validarEnvelope(mensagem)) {
    erros.push(...validarEnvelope.errors.map((e: any) => `envelope${e.instancePath} ${e.message}`))
  }
  if (!esquema.definitions.dados[mensagem.tipo]) {
    erros.push(`tipo ${mensagem.tipo} não existe no contrato`)
    return erros
  }
  const validarDados = ajv.getSchema(`mensagens#/definitions/dados/${mensagem.tipo}`)
  if (!validarDados(mensagem.dados)) {
    erros.push(...validarDados.errors.map((e: any) => `dados${e.instancePath} ${e.message}`))
  }
  return erros
}
