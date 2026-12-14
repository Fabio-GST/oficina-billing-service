import { ConflitoDeConcorrencia } from '#shared/use-cases/conflito-de-concorrencia'
import { cliente } from './contexto-transacional.js'

/** Violação de chave única no PostgreSQL (23505) ou no SQLite dos testes. */
export function ehViolacaoDeUnicidade(erro: unknown): boolean {
  const codigo = (erro as { code?: string } | null)?.code
  return (
    codigo === '23505' ||
    codigo === 'SQLITE_CONSTRAINT_UNIQUE' ||
    codigo === 'SQLITE_CONSTRAINT_PRIMARYKEY'
  )
}

/** Insere a linha; se a chave já existir, falha com `ConflitoDeConcorrencia`. */
export async function inserir(tabela: string, linha: Record<string, unknown>): Promise<void> {
  try {
    await cliente().table(tabela).insert(linha)
  } catch (erro) {
    if (ehViolacaoDeUnicidade(erro)) throw new ConflitoDeConcorrencia()
    throw erro
  }
}

/**
 * Atualiza a linha `id` somente se ela ainda estiver na versão lida (controle
 * otimista de concorrência); caso contrário falha com `ConflitoDeConcorrencia`.
 */
export async function atualizarNaVersao(
  tabela: string,
  id: string,
  versaoLida: number,
  linha: Record<string, unknown>
): Promise<void> {
  const alteradas = await cliente()
    .from(tabela)
    .where('id', id)
    .where('versao', versaoLida)
    .update({ ...linha, versao: versaoLida + 1 })
  if (linhasAfetadas(alteradas) !== 1) throw new ConflitoDeConcorrencia()
}

/** Quantidade de linhas afetadas por update/delete (formato varia por driver). */
export function linhasAfetadas(resultado: unknown): number {
  return Array.isArray(resultado) ? resultado.length : Number(resultado)
}

/** Coluna JSON: objeto no PostgreSQL, texto no SQLite. */
export function lerJson<T>(valor: unknown): T {
  return (typeof valor === 'string' ? JSON.parse(valor) : valor) as T
}

/** Grava como texto JSON, aceito pelas colunas `jsonb` e pelo SQLite. */
export function json(valor: unknown): string {
  return JSON.stringify(valor)
}

/** Coluna de data: `Date` no PostgreSQL, texto ISO no SQLite. */
export function lerData(valor: unknown): Date {
  return valor instanceof Date ? valor : new Date(String(valor))
}

export function lerDataOpcional(valor: unknown): Date | null {
  return valor === null || valor === undefined ? null : lerData(valor)
}

/** Datas são gravadas em ISO 8601 (UTC): comparáveis nos dois bancos. */
export function data(valor: Date | null | undefined): string | null {
  return valor ? valor.toISOString() : null
}
