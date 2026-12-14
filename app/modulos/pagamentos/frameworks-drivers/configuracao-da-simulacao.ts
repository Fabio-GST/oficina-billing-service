/** Segredo da simulação de webhook; nulo (desligada) em produção. */
export class ConfiguracaoDaSimulacao {
  constructor(readonly segredo: string | null) {}
}
