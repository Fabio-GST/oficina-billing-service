import type { Relogio } from '#shared/use-cases/relogio'

/** Relógio real, registrado no container (os testes o trocam por um fixo). */
export class RelogioDoSistema implements Relogio {
  agora(): Date {
    return new Date()
  }
}
