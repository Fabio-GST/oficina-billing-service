import { ConflitoDeConcorrencia } from './conflito-de-concorrencia.js'
import type { Mensagem } from './mensagem.js'
import type { UnidadeDeTrabalho } from './unidade-de-trabalho.js'

/** Reage a um tipo de mensagem recebida da fila. */
export interface ManipuladorDeMensagem {
  readonly tipo: string
  manipular(mensagem: Mensagem): Promise<void>
}

/** Registro das mensagens já processadas, para descartar reentregas. */
export interface RegistroDeMensagensProcessadas {
  jaProcessada(id: string): Promise<boolean>
  /** Deve falhar com `ConflitoDeConcorrencia` se o `id` já estiver registrado. */
  marcar(id: string): Promise<void>
}

export type ResultadoDoProcessamento = 'processada' | 'duplicada' | 'ignorada'

/**
 * Consumidor idempotente (ADR 0010). A fila entrega **ao menos uma vez**; aqui
 * o efeito do manipulador e a marcação do `id` ocorrem na mesma Unidade de
 * Trabalho, de modo que uma reentrega não repete o efeito.
 *
 * Erros são propagados: a mensagem permanece na fila para nova tentativa e,
 * esgotadas as tentativas, segue para a DLQ.
 */
export class ProcessadorDeMensagens {
  private readonly manipuladores = new Map<string, ManipuladorDeMensagem>()

  constructor(
    private readonly registro: RegistroDeMensagensProcessadas,
    private readonly unidadeDeTrabalho: UnidadeDeTrabalho
  ) {}

  registrar(manipulador: ManipuladorDeMensagem): void {
    this.manipuladores.set(manipulador.tipo, manipulador)
  }

  get tiposAceitos(): string[] {
    return [...this.manipuladores.keys()]
  }

  async processar(mensagem: Mensagem): Promise<ResultadoDoProcessamento> {
    const manipulador = this.manipuladores.get(mensagem.tipo)
    if (!manipulador) return 'ignorada'
    if (await this.registro.jaProcessada(mensagem.id)) return 'duplicada'

    try {
      await this.unidadeDeTrabalho.executar(async () => {
        await manipulador.manipular(mensagem)
        await this.registro.marcar(mensagem.id)
      })
    } catch (erro) {
      // Duas entregas simultâneas da mesma mensagem: a que perdeu a corrida
      // encontra o `id` já marcado e não deve ser tratada como falha.
      if (
        erro instanceof ConflitoDeConcorrencia &&
        (await this.registro.jaProcessada(mensagem.id))
      ) {
        return 'duplicada'
      }
      throw erro
    }
    return 'processada'
  }
}
