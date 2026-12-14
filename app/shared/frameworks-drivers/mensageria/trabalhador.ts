/**
 * Laço de segundo plano: repete `rodada` até ser parado, aguardando `intervalo`
 * entre as rodadas e um intervalo maior depois de um erro (para não martelar um
 * serviço fora do ar). `parar` espera a rodada em curso terminar, o que
 * permite desligar o pod sem interromper o processamento de uma mensagem.
 */
export class Trabalhador {
  private ativo = false
  private laco: Promise<void> | null = null
  private acordar: (() => void) | null = null

  constructor(
    readonly nome: string,
    private readonly rodada: () => Promise<unknown>,
    private readonly opcoes: {
      intervaloMs: number
      esperaAposErroMs: number
      aoFalhar: (nome: string, erro: unknown) => void
    }
  ) {}

  iniciar(): void {
    if (this.ativo) return
    this.ativo = true
    this.laco = this.executar()
  }

  async parar(): Promise<void> {
    this.ativo = false
    this.acordar?.()
    await this.laco
    this.laco = null
  }

  private async executar(): Promise<void> {
    while (this.ativo) {
      let espera = this.opcoes.intervaloMs
      try {
        await this.rodada()
      } catch (erro) {
        this.opcoes.aoFalhar(this.nome, erro)
        espera = this.opcoes.esperaAposErroMs
      }
      // Mesmo sem intervalo, devolve o controle ao event loop entre as rodadas:
      // uma rodada que termina sem E/S não pode monopolizar o processo.
      if (this.ativo) await this.aguardar(espera)
    }
  }

  private aguardar(ms: number): Promise<void> {
    return new Promise((resolver) => {
      const temporizador = setTimeout(resolver, Math.max(ms, 0))
      this.acordar = () => {
        clearTimeout(temporizador)
        resolver()
      }
    })
  }
}
