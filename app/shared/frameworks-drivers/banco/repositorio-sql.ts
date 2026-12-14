import type { Entidade } from '#shared/entities/entidade'
import { atualizarNaVersao, inserir } from './sql.js'

/**
 * Base dos repositórios SQL com **controle otimista de concorrência**: guarda a
 * versão com que cada agregado foi lido e só grava se a linha continuar nela.
 * Agregado novo é inserido; se outra operação já o inseriu (chave única), a
 * gravação falha com `ConflitoDeConcorrencia` em vez de sobrescrever.
 */
export abstract class RepositorioSql<A extends Entidade> {
  private readonly versoes = new WeakMap<A, number>()

  protected abstract readonly tabela: string
  protected abstract paraLinha(agregado: A): Record<string, unknown>
  protected abstract paraDominio(linha: Record<string, any>): A

  /** Reconstitui o agregado e memoriza a versão lida. */
  protected reconstituir(linha: Record<string, any>): A {
    const agregado = this.paraDominio(linha)
    this.versoes.set(agregado, Number(linha.versao))
    return agregado
  }

  protected async gravar(agregado: A): Promise<void> {
    const lida = this.versoes.get(agregado)
    const linha = { ...this.paraLinha(agregado), atualizado_em: new Date().toISOString() }
    if (lida === undefined) {
      await inserir(this.tabela, { ...linha, versao: 1 })
      this.versoes.set(agregado, 1)
      return
    }
    await atualizarNaVersao(this.tabela, agregado.id, lida, linha)
    this.versoes.set(agregado, lida + 1)
  }
}
