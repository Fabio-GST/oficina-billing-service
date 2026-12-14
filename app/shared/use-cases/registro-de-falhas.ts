/**
 * Registro de falhas que o caso de uso decide não propagar (por exemplo, o
 * provedor de pagamentos fora do ar quando há retentativa em segundo plano).
 * A falha não some: vai para o log e, dele, para o New Relic.
 */
export interface RegistroDeFalhas {
  registrar(descricao: string, erro: unknown, contexto?: Record<string, unknown>): void
}
