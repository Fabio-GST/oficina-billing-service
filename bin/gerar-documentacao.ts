/*
|--------------------------------------------------------------------------
| Geração da especificação OpenAPI
|--------------------------------------------------------------------------
|
| Grava `swagger.json` na raiz do projeto. Roda antes do build da imagem (ver
| Dockerfile): as anotações dos controllers só existem nos fontes TypeScript,
| então em produção o serviço serve este arquivo.
|
| É um entrypoint próprio, e não um comando do ace, porque o carregador de
| comandos do ace valida os metadados com a biblioteca `jsonschema`, que falha
| ("Invalid URL") nas versões de Node da imagem Alpine.
|
| Uso: npm run docs:gerar
|
*/

import 'reflect-metadata'
import { writeFile } from 'node:fs/promises'
import { Ignitor, prettyPrintError } from '@adonisjs/core'

const APP_ROOT = new URL('../', import.meta.url)

const IMPORTER = (filePath: string) => {
  if (filePath.startsWith('./') || filePath.startsWith('../')) {
    return import(new URL(filePath, APP_ROOT).href)
  }
  return import(filePath)
}

const app = new Ignitor(APP_ROOT, { importer: IMPORTER }).createApp('console')

try {
  await app.init()
  await app.boot()
  // `start` executa os preloads (entre eles, o registro das rotas).
  await app.start(async () => {
    if (app.inProduction) {
      throw new Error('A geração lê os fontes TypeScript: rode fora de produção, antes do build.')
    }
    const router = await app.container.make('router')
    router.commit()

    const { ARQUIVO_DA_ESPECIFICACAO, gerarEspecificacao } = await import('#start/documentacao')
    const especificacao = await gerarEspecificacao()
    const caminhos = Object.keys(especificacao.paths ?? {}).length
    if (caminhos === 0) throw new Error('Especificação gerada sem nenhuma rota.')

    await writeFile(app.makePath(ARQUIVO_DA_ESPECIFICACAO), JSON.stringify(especificacao, null, 2))
    console.log(`${ARQUIVO_DA_ESPECIFICACAO} gerado com ${caminhos} caminhos`)
  })
} catch (erro) {
  process.exitCode = 1
  await prettyPrintError(erro)
} finally {
  await app.terminate()
}
