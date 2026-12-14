/** Fonte da hora atual: substituível nos testes de prazo e expiração. */
export interface Relogio {
  agora(): Date
}

export const relogioDoSistema: Relogio = { agora: () => new Date() }
