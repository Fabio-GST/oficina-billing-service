/*
|--------------------------------------------------------------------------
| Especificação OpenAPI
|--------------------------------------------------------------------------
|
| A especificação é gerada pelo adonis-autoswagger a partir das rotas e das
| anotações dos controllers e, em seguida, pós-processada para deixar TODA a
| documentação em português: descrições das seções por domínio, ordem dos
| domínios e tradução das respostas genéricas do pacote.
|
| As anotações só existem nos fontes TypeScript. Em desenvolvimento e nos
| testes a especificação é gerada a cada requisição; em produção é servido o
| arquivo `swagger.json` gravado antes do build por `npm run docs:gerar`.
|
*/

import { readFile } from 'node:fs/promises'
import app from '@adonisjs/core/services/app'
import router from '@adonisjs/core/services/router'
import AutoSwagger from 'adonis-autoswagger'
import swagger from '#config/swagger'

export const ARQUIVO_DA_ESPECIFICACAO = 'swagger.json'

/** Descrição de cada seção por domínio (bounded context). Chaves em MAIÚSCULAS
 *  porque o autoswagger normaliza os nomes das tags. */
const DESCRICOES_POR_DOMINIO: Record<string, string> = {
  'ORÇAMENTOS': 'Orçamentos gerados a partir do diagnóstico; consulta e decisão no balcão.',
  'PORTAL DO CLIENTE':
    'Rotas do cliente autenticado por CPF: seus orçamentos, aprovação (com link de pagamento) e recusa.',
  'PAGAMENTOS': 'Cobrança no Mercado Pago, confirmação, nota fiscal e estorno.',
  'WEBHOOKS': 'Notificações de pagamento do Mercado Pago e simulação em homologação.',
}

const ORDEM_DOS_DOMINIOS = Object.keys(DESCRICOES_POR_DOMINIO)

/** Respostas genéricas do pacote (fixas em inglês) traduzidas para PT. */
const TRADUCOES: Record<string, string> = {
  Forbidden: 'Token de acesso ausente ou inválido',
  Accepted: 'Requisição aceita',
  Created: 'Recurso criado',
  NotFound: 'Recurso não encontrado',
  NotAcceptable: 'Requisição não aceitável',
}

/** Gera a especificação a partir das rotas e das anotações dos controllers. */
export async function gerarEspecificacao(): Promise<Record<string, any>> {
  // Fora de produção, `json` extrai a especificação dos fontes.
  const doc = (await AutoSwagger.default.json(router.toJSON(), swagger)) as any

  // Deduplica as tags (o autoswagger cria uma por operação), aplica as
  // descrições em PT e ordena as seções por domínio.
  if (Array.isArray(doc.tags)) {
    const vistas = new Set<string>()
    doc.tags = doc.tags.filter((t: { name: string }) => {
      if (vistas.has(t.name)) return false
      vistas.add(t.name)
      return true
    })
    for (const tag of doc.tags) {
      if (DESCRICOES_POR_DOMINIO[tag.name]) {
        tag.description = DESCRICOES_POR_DOMINIO[tag.name]
      }
    }
    const posicao = (nome: string) => {
      const i = ORDEM_DOS_DOMINIOS.indexOf(nome)
      return i === -1 ? Number.MAX_SAFE_INTEGER : i
    }
    doc.tags.sort((a: { name: string }, b: { name: string }) => posicao(a.name) - posicao(b.name))
  }

  const respostas = doc.components?.responses
  if (respostas) {
    for (const [chave, descricao] of Object.entries(TRADUCOES)) {
      if (respostas[chave]) respostas[chave].description = descricao
    }
  }

  return doc
}

/** Especificação a servir: o arquivo do build em produção; gerada na hora fora dela. */
export async function obterEspecificacao(): Promise<Record<string, any>> {
  if (app.inProduction) {
    return JSON.parse(await readFile(app.makePath(ARQUIVO_DA_ESPECIFICACAO), 'utf8'))
  }
  return gerarEspecificacao()
}
